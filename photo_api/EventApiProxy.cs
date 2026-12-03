// Extends the existing authenticated photo listener with a fixed loopback event backend.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace EventDesk.PhotoApi
{
    public interface IEventApiTransport
    {
        byte[] Forward(string path, byte[] json, int timeoutMilliseconds);
    }

    public sealed class EventProxyReply
    {
        public readonly int Status;
        public readonly byte[] Bytes;
        public EventProxyReply(int status, byte[] bytes) { Status = status; Bytes = bytes; }
    }

    // Carries only an allowlisted protocol status; never retains an upstream body.
    public sealed class EventApiStatusException : Exception
    {
        public readonly int Status;
        public EventApiStatusException(int status) : base("Event backend rejected the request.")
        {
            if (!IsSafeStatus(status) && status != 429) throw new ArgumentException("Invalid event status.");
            Status = status;
        }
        public static bool IsSafeStatus(int status)
        {
            return status == 400 || status == 401 || status == 403 || status == 404
                || status == 405 || status == 409 || status == 413 || status == 415;
        }

        public static bool IsSafePhotoStatus(int status)
        {
            return status != 409 && (IsSafeStatus(status) || status == 429);
        }
    }

    public sealed class EventApiProxy
    {
        public const int MaxRequestBytes = 12 * 1024 * 1024;
        public const int MaxResponseBytes = 24 * 1024 * 1024;
        internal const int MaxPhotoRequestBytes = 16 * 1024;
        internal const int MaxConcurrentPhotos = 10;
        private readonly IEventApiTransport transport;
        private readonly int deadlineMilliseconds;
        private readonly ISafeLog log;
        private readonly SemaphoreSlim slots = new SemaphoreSlim(16, 16);
        private readonly SemaphoreSlim photoSlots = new SemaphoreSlim(MaxConcurrentPhotos, MaxConcurrentPhotos);
        private static readonly Regex JsonMedia = new Regex("\\Aapplication/json(?:\\s*;\\s*charset\\s*=\\s*(?:utf-8|\"utf-8\"))?\\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

        public EventApiProxy(IEventApiTransport value) : this(value, 30000, null) { }
        public EventApiProxy(IEventApiTransport value, ISafeLog safeLog) : this(value, 30000, safeLog) { }
        public EventApiProxy(IEventApiTransport value, int deadline) : this(value, deadline, null) { }
        public EventApiProxy(IEventApiTransport value, int deadline, ISafeLog safeLog)
        {
            if (value == null || deadline < 1 || deadline > 30000) throw new ArgumentException("Invalid event proxy configuration.");
            transport = value; deadlineMilliseconds = deadline; log = safeLog;
        }

        public static bool IsRoute(string path)
        {
            return path == "/v1/event/request" || path == "/v1/event/snapshot" || IsPhotoRoute(path);
        }

        internal static bool IsPhotoRoute(string path)
        {
            return path == "/v1/event/employee-photo";
        }

        public static bool IsJson(string contentType)
        {
            return contentType != null && contentType.Length <= 128 && JsonMedia.IsMatch(contentType.Trim());
        }

        public EventProxyReply Process(string path, string method, string contentType, Stream body, long contentLength)
        {
            Stopwatch deadline = Stopwatch.StartNew();
            if (!IsRoute(path)) return Failure(404, "Not found.");
            if (method != "POST") return Failure(405, "Method not allowed.");
            if (!IsJson(contentType)) return Failure(415, "Use application/json.");
            bool photo = IsPhotoRoute(path);
            int requestLimit = photo ? MaxPhotoRequestBytes : MaxRequestBytes;
            if (contentLength > requestLimit) return Failure(413, "Request is too large.");
            if (contentLength == 0 || contentLength < -1 || body == null) return Failure(400, "Invalid request.");
            SemaphoreSlim admission = photo ? photoSlots : slots;
            if (!admission.Wait(0)) return Unavailable(photo ? "event_photo_busy" : "event_busy");
            try
            {
                byte[] bytes;
                using (body) bytes = ReadRequest(body, contentLength, deadline, requestLimit);
                if (bytes.Length == 0) return Failure(400, "Invalid request.");
                byte[] result = transport.Forward(path, bytes, Remaining(deadline));
                Remaining(deadline);
                if (photo)
                {
                    if (!ValidJpeg(result)) return Unavailable("event_photo_invalid");
                }
                else if (result == null || result.Length == 0 || result.Length > MaxResponseBytes)
                    return Failure(400, "Invalid event response.");
                return new EventProxyReply(200, result);
            }
            catch (BodyTooLargeException) { return Failure(413, "Request is too large."); }
            catch (IncompleteBodyException) { return Failure(400, "Invalid request."); }
            catch (EventApiStatusException error)
            {
                bool safe = photo ? EventApiStatusException.IsSafePhotoStatus(error.Status) : EventApiStatusException.IsSafeStatus(error.Status);
                return Failure(safe ? error.Status : 400, "Event request rejected.");
            }
            catch (InvalidDataException)
            {
                return deadline.ElapsedMilliseconds >= deadlineMilliseconds ? Unavailable("event_timeout")
                    : photo ? Unavailable("event_photo_invalid") : Failure(400, "Invalid event response.");
            }
            catch (TimeoutException) { return Unavailable("event_timeout"); }
            catch (Exception) { return Unavailable(deadline.ElapsedMilliseconds >= deadlineMilliseconds ? "event_timeout" : "event_upstream_error"); }
            finally { admission.Release(); }
        }

        private static bool ValidJpeg(byte[] bytes)
        {
            return bytes != null && bytes.Length >= 5 && bytes.Length <= PhotoHttpServer.MaxPhotoBytes
                && bytes[0] == 255 && bytes[1] == 216 && bytes[2] == 255
                && bytes[bytes.Length - 2] == 255 && bytes[bytes.Length - 1] == 217;
        }

        public void Handle(HttpListenerContext context)
        {
            EventProxyReply reply = Process(context.Request.RawUrl, context.Request.HttpMethod,
                context.Request.ContentType, context.Request.InputStream, context.Request.ContentLength64);
            HttpListenerResponse response = context.Response;
            response.StatusCode = reply.Status;
            response.ContentType = reply.Status == 200 && IsPhotoRoute(context.Request.RawUrl)
                ? "image/jpeg" : "application/json; charset=utf-8";
            response.ContentLength64 = reply.Bytes.Length;
            response.KeepAlive = false;
            response.Headers["Cache-Control"] = "private, no-store";
            response.Headers["X-Content-Type-Options"] = "nosniff";
            if (reply.Status == 405) response.Headers["Allow"] = "POST";
            if (reply.Status == 401) response.AddHeader("WWW-Authenticate", "Bearer");
            if (context.Request.HttpMethod != "HEAD") response.OutputStream.Write(reply.Bytes, 0, reply.Bytes.Length);
        }

        private int Remaining(Stopwatch deadline)
        {
            long remaining = deadlineMilliseconds - deadline.ElapsedMilliseconds;
            if (remaining <= 0) throw new TimeoutException();
            return (int)remaining;
        }

        private byte[] ReadRequest(Stream stream, long expected, Stopwatch deadline, int limit)
        {
            using (MemoryStream bytes = new MemoryStream())
            {
                byte[] buffer = new byte[16384];
                while (true)
                {
                    int remaining = Remaining(deadline);
                    Task<int> reading = stream.ReadAsync(buffer, 0, Math.Min(buffer.Length, limit - (int)bytes.Length + 1));
                    if (!reading.Wait(remaining))
                    {
                        // Closing the request stream cancels pending I/O; observe a late fault.
                        reading.ContinueWith(delegate(Task<int> completed) { GC.KeepAlive(completed.Exception); }, TaskContinuationOptions.OnlyOnFaulted);
                        throw new TimeoutException();
                    }
                    int read = reading.Result;
                    if (read == 0) break;
                    if (bytes.Length + read > limit) throw new BodyTooLargeException();
                    bytes.Write(buffer, 0, read);
                }
                if (expected >= 0 && bytes.Length != expected) throw new IncompleteBodyException();
                return bytes.ToArray();
            }
        }

        private static EventProxyReply Failure(int status, string message)
        {
            return new EventProxyReply(status, Encoding.UTF8.GetBytes("{\"error\":\"" + message + "\"}"));
        }

        private EventProxyReply Unavailable(string category)
        {
            try { if (log != null) log.Write(category, 0); }
            catch (Exception) { Trace.WriteLine("EventDeskPhotoApi event_log_unavailable"); }
            return Failure(503, "Event service unavailable.");
        }
        private sealed class BodyTooLargeException : Exception { }
        private sealed class IncompleteBodyException : Exception { }
    }

    public sealed class HttpEventApiTransport : IEventApiTransport
    {
        private readonly string apiToken;
        public HttpEventApiTransport(string token)
        {
            if (!ConfigStore.ValidToken(token)) throw new ArgumentException("Invalid event proxy configuration.");
            apiToken = token;
        }

        public byte[] Forward(string path, byte[] json, int timeoutMilliseconds)
        {
            int requestLimit = EventApiProxy.IsPhotoRoute(path) ? EventApiProxy.MaxPhotoRequestBytes : EventApiProxy.MaxRequestBytes;
            if (!EventApiProxy.IsRoute(path) || json == null || json.Length == 0 || json.Length > requestLimit
                || timeoutMilliseconds < 1 || timeoutMilliseconds > 30000)
                throw new ArgumentException("Invalid event request.");
            HttpWebRequest request = CreateRequest(path, json.Length, timeoutMilliseconds);
            return ForwardRequest(request, json, timeoutMilliseconds);
        }

        private byte[] ForwardRequest(HttpWebRequest request, byte[] json, int timeoutMilliseconds)
        {
            bool photo = EventApiProxy.IsPhotoRoute(request.RequestUri.AbsolutePath);
            int responseLimit = photo ? PhotoHttpServer.MaxPhotoBytes : EventApiProxy.MaxResponseBytes;
            using (Timer abort = new Timer(delegate { request.Abort(); }, null, timeoutMilliseconds, Timeout.Infinite))
            {
                try
                {
                    using (Stream upload = request.GetRequestStream()) upload.Write(json, 0, json.Length);
                    using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                    {
                        bool mediaMatches = photo ? response.ContentType == "image/jpeg" : EventApiProxy.IsJson(response.ContentType);
                        if (response.StatusCode != HttpStatusCode.OK || !mediaMatches
                            || response.ContentLength > responseLimit
                            || !(String.IsNullOrEmpty(response.ContentEncoding) || response.ContentEncoding == "identity"))
                            throw new InvalidDataException("Invalid event response.");
                        return ReadResponse(response.GetResponseStream(), response.ContentLength, responseLimit);
                    }
                }
                catch (WebException error)
                {
                    HttpWebResponse failed = error.Response as HttpWebResponse;
                    int status = failed == null ? 0 : (int)failed.StatusCode;
                    if (error.Response != null) error.Response.Close();
                    bool safe = photo ? EventApiStatusException.IsSafePhotoStatus(status) : EventApiStatusException.IsSafeStatus(status);
                    if (safe) throw new EventApiStatusException(status);
                    if (status >= 300 && status < 500) throw new EventApiStatusException(400);
                    throw;
                }
                finally { request.Abort(); }
            }
        }

        private HttpWebRequest CreateRequest(string path, int length, int timeoutMilliseconds)
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:8766" + path);
            request.Method = "POST";
            request.Proxy = null;
            request.AllowAutoRedirect = false;
            request.UseDefaultCredentials = false;
            request.Credentials = null;
            request.KeepAlive = false;
            request.AllowWriteStreamBuffering = false;
            request.Timeout = timeoutMilliseconds;
            request.ReadWriteTimeout = timeoutMilliseconds;
            request.ContentType = "application/json; charset=utf-8";
            request.ContentLength = length;
            request.Headers["Authorization"] = "Bearer " + apiToken;
            request.ServicePoint.ConnectionLimit = 16;
            if (EventApiProxy.IsPhotoRoute(path))
            {
                request.Accept = "image/jpeg";
                request.ConnectionGroupName = "EventDeskEmployeePhotos";
            }
            return request;
        }

        private static byte[] ReadResponse(Stream stream, long expected, int limit)
        {
            using (stream)
            using (MemoryStream bytes = new MemoryStream())
            {
                byte[] buffer = new byte[16384];
                while (true)
                {
                    int read = stream.Read(buffer, 0, Math.Min(buffer.Length, limit - (int)bytes.Length + 1));
                    if (read == 0) break;
                    if (bytes.Length + read > limit) throw new InvalidDataException("Invalid event response.");
                    bytes.Write(buffer, 0, read);
                }
                if (bytes.Length == 0 || (expected >= 0 && bytes.Length != expected)) throw new InvalidDataException("Invalid event response.");
                return bytes.ToArray();
            }
        }
    }
}
