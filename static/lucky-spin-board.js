'use strict';

// The draw service supplies the stops. Shuffling changes only the printed reel bands.
window.EventDeskLuckySpinBoard = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const STEP = Math.PI / 5;
  const FIRST_STOP_MS = 4100;
  const STOP_STAGGER_MS = 400;
  const RADIUS = 98;
  const EYE = 2.8; // Camera distance in drum radii.
  const FOCAL = Math.sqrt(EYE * EYE - 1);
  const locations = [[], [300], [201,399], [152,300,448]];
  let serial = 0;

  function element(tag, attributes, parent) {
    const part = document.createElementNS(NS, tag);
    for (const [key,value] of Object.entries(attributes)) part.setAttribute(key,value);
    parent.append(part);
    return part;
  }
  function create(host,reducedMotion) {
    const {displayDigits,reelTravel} = window.EventDeskDigitDraw;
    const prefix = 'spin-drum-' + (++serial) + '-';
    const fill = key => 'url(#' + prefix + key + ')';
    host.replaceChildren();
    const svg = element('svg',{viewBox:'0 0 600 324',width:'100%',height:'100%',role:'img'},host);
    const defs = element('defs',{},svg);
    function gradient(id,stops,attrs = {}) {
      const paint = element('linearGradient',{id:prefix+id,x1:0,x2:0,y1:0,y2:1,...attrs},defs);
      for (const [offset,color,opacity=1] of stops) {
        element('stop',{offset,'stop-color':color,'stop-opacity':opacity},paint);
      }
    }
    gradient('brass',[[0,'#723d12'],[.05,'#cc8531'],[.1,'#fff2bb'],[.17,'#e5a236'],
      [.35,'#9c5a16'],[.48,'#ffe2a0'],[.505,'#fff9d9'],[.55,'#b97c24'],[.80,'#8d4d12'],[.93,'#f8c559'],[1,'#673609']]);
    gradient('porcelain',[[0,'#75603c'],[.08,'#ba9f72'],[.22,'#f2dfb6'],[.36,'#fff4db'],[.48,'#fffbea'],
      [.57,'#fff2d2'],[.73,'#f1d8ab'],[.86,'#cfb07d'],[.96,'#957748'],[1,'#6c5330']]);
    gradient('tile',[[0,'#fffded'],[.10,'#fff6d8'],[.49,'#fff1ce'],[.84,'#f5dda5'],[1,'#deb777']],{x2:.18});
    gradient('rolled-edge',[[0,'#7e4410'],[.07,'#ffce65'],[.13,'#fffae4'],[.20,'#d08c23'],
      [.38,'#785020'],[.48,'#ffe2a0'],[.53,'#fff9de'],[.58,'#b96814'],[.82,'#7c4311'],[.92,'#fbc560'],[1,'#65360d']]);
    gradient('sides',[[0,'#4e2c13',.5],[.045,'#fff8dc',.52],[.09,'#dbb775',.28],[.2,'#fff8e8',.04],
      [.7,'#fff',0],[.92,'#997345',.15],[1,'#533817',.47]],{x2:1,y2:0});
    gradient('ink',[[0,'#283f6b'],[.26,'#122952'],[.8,'#0a1e42'],[1,'#081735']]);
    gradient('lacquer',[[0,'#3c7597'],[.1,'#afdcf0'],[.17,'#194574'],[.45,'#092140'],[.8,'#061127'],[1,'#285478']]);
    gradient('glass',[[0,'#34263c',.6],[.09,'#513653',.31],[.21,'#f8efd8',.15],[.32,'#fff',0],
      [.64,'#fff',0],[.84,'#392d44',.17],[.97,'#34273a',.47],[1,'#674524',.52]]);
    // The stationary line on the glass fades across the printing to keep its ink legible.
    gradient('payline',[[0,'#fff097'],[.11,'#ffbb46'],[.28,'#f8a63b',.56],[.38,'#ffd07e',.03],
      [.62,'#ffd07e',.03],[.72,'#f8a63b',.56],[.89,'#ffbb46'],[1,'#fff097']],{x2:1,y2:0});
    const shadow = element('radialGradient',{id:prefix+'shadow'},defs);
    for (const [offset,opacity] of [[0,.83],[.54,.62],[1,0]]) {
      element('stop',{offset,'stop-color':'#030719','stop-opacity':opacity},shadow);
    }
    const blur = element('filter',{id:prefix+'blur',x:'-5%',y:'-12%',width:'110%',height:'124%', 'color-interpolation-filters':'sRGB'},defs);
    element('feGaussianBlur',{stdDeviation:'0 2.3'},blur);

    // Both bearing pedestals touch the platform and share one horizontal drive shaft.
    element('ellipse',{cx:300,cy:275,rx:289,ry:26,fill:fill('shadow')},svg);
    for (const x of [34,566]) {
      const stand = element('g',{transform:'translate('+x+' 0)'},svg);
      element('path',{d:'M-13 160Q-15 145 0 142Q15 144 14 160L17 250Q17 259 25 265L25 272H-25V265Q-17 260-17 250Z',
        fill:fill('lacquer'),stroke:fill('brass'),'stroke-width':4},stand);
      element('path',{d:'M-7 175L-11 254M7 175L11 254',fill:'none',stroke:'#53bfda','stroke-width':1.8},stand);
      element('rect',{x:-29,y:267,width:58,height:8,rx:3,fill:fill('brass'),stroke:'#865a20'},stand);
    }
    element('rect',{x:20,y:153,width:560,height:17,rx:7,fill:fill('brass'),stroke:'#694116'},svg);
    for (const x of [35,565]) {
      element('ellipse',{cx:x,cy:161,rx:14,ry:21,fill:fill('brass'),stroke:'#805522','stroke-width':2},svg);
      element('ellipse',{cx:x,cy:161,rx:7,ry:12,fill:fill('lacquer'),stroke:'#f5d488'},svg);
    }
    element('rect',{x:44,y:156,width:512,height:10,rx:5,fill:'#ffad21',opacity:.32},svg);
    element('rect',{x:44,y:159.5,width:512,height:3,rx:1.5,fill:'#fff2a6'},svg);

    const reels = Array.from({length:3},(_,index) => {
      const group = element('g',{'data-spin-reel':index},svg);
      const panel = 'M-80 -98H77C88 -98 92 -55 92 0S88 98 77 98H-80C-90 98 -94 55 -94 0S-90 -98 -80 -98Z';
      const clip = element('clipPath',{id:prefix+'paper-'+index},defs);
      element('path',{d:panel},clip);
      element('ellipse',{cx:4,cy:105,rx:106,ry:16,fill:fill('shadow')},group);
      element('ellipse',{cx:81,cy:0,rx:19,ry:102,fill:fill('brass'),stroke:'#673910','stroke-width':2},group);
      element('ellipse',{cx:85,cy:0,rx:11,ry:91,fill:fill('lacquer'),stroke:'#ffd47c','stroke-width':2},group);
      element('ellipse',{cx:87,cy:0,rx:5,ry:67,fill:fill('brass')},group);
      element('path',{d:panel,fill:fill('porcelain'),stroke:fill('brass'),'stroke-width':8,'stroke-linejoin':'round'},group);
      const band = element('g',{},element('g',{'clip-path':fill('paper-'+index)},group));
      const faces = Array.from({length:10},() => {
        const row = element('g',{},band);
        element('rect',{x:-79,y:-43,width:156,height:86,rx:12,fill:fill('tile'),stroke:'#9c661e','stroke-width':2.6},row);
        element('path',{d:'M-76 28V-29Q-76-40-65-40H62Q72-40 74-32',fill:'none',stroke:'#fffde9','stroke-width':2.4},row);
        const glyph = element('text',{x:-2,y:-5,'font-family':'Georgia, Cambria, serif','font-size':84,'font-style':'italic','font-weight':700,
          'font-variant-numeric':'lining-nums tabular-nums','text-anchor':'middle','dominant-baseline':'central',
          fill:fill('ink'),stroke:'#fff4d3','stroke-width':1.9,'paint-order':'stroke fill'},row);
        return {row,glyph};
      });
      element('path',{d:panel,fill:fill('sides')},group);
      element('path',{d:panel,fill:fill('glass')},group);
      for (const side of [-1,1]) {
        const rim=element('g',{transform:'scale('+side+' 1)'},group);
        element('path',{d:'M74-99Q89-103 94-78C102-37 102 41 94 79Q89 103 74 99C92 76 92-76 74-99Z',
          fill:fill('rolled-edge'),stroke:'#9f651e','stroke-width':1.5},rim);
        element('path',{d:'M78-97C93-83 98-31 97-9M96 43Q93 88 80 97',fill:'none',stroke:'#fff0b5','stroke-width':2.2},rim);
        element('path',{d:'M76-96C91-69 91 66 76 96',fill:'none',stroke:'#653711','stroke-width':1.7},rim);
      }
      element('rect',{x:-98,y:-4,width:196,height:8,rx:4,fill:fill('payline'),opacity:.22},group);
      element('rect',{x:-98,y:-1.35,width:196,height:2.7,rx:1.35,fill:fill('payline')},group);
      return {group,band,faces,order:[],position:0,x:300,width:0,blurred:false};
    });
    // The index markers are fixed to the bearings, independently of the drums.
    for (const [x,dir] of [[41,1],[559,-1]]) {
      element('path',{d:'M-3 -8L12 0L-3 8Z',transform:'translate('+x+' 161) scale('+dir+' 1)',
        fill:'#fff2ac',stroke:'#e7942c','stroke-width':2},svg);
    }

    let count = 0, frame = 0, resizeFrame = 0, pending = null;
    function pose(reel,x,width) {
      reel.x=x; reel.width=width;
      reel.group.setAttribute('transform','translate('+x.toFixed(2)+' 161) scale('+(width/200).toFixed(4)+' 1)');
    }
    function layout(n,animate) {
      if (resizeFrame) cancelAnimationFrame(resizeFrame);
      resizeFrame=0;
      count=n;
      host.dataset.reelCount=String(n);
      const width=n===3?138:186;
      const lanes=reels.slice(0,n).map((reel,i) => ({reel,from:reel.width?reel.x:516,width:reel.width,x:locations[n][i]}));
      for (const [i,reel] of reels.entries()) {
        reel.group.setAttribute('display',i<n?'inline':'none');
        if (i>=n) reel.width=0;
      }
      const start=performance.now();
      function fit(now) {
        const t=animate && !reducedMotion?.matches ? Math.min(1,(now-start)/280) : 1;
        const f=t*t*(3-2*t);
        for (const lane of lanes) pose(lane.reel,lane.from+(lane.x-lane.from)*f,lane.width+(width-lane.width)*f);
        resizeFrame=t<1?requestAnimationFrame(fit):0;
      }
      fit(start);
    }
    function position(reel,value,fast=false) {
      reel.position=value;
      if (fast!==reel.blurred) {
        reel.blurred=fast;
        reel.band.setAttribute('filter',fast?fill('blur'):'none');
      }
      for (let i=0;i<10;i++) {
        const angle=(i-value)*STEP, depth=Math.cos(angle), face=reel.faces[i];
        const visible=depth>1/EYE;
        face.row.setAttribute('visibility',visible?'visible':'hidden');
        if (!visible) continue;
        // Project the tangent plate through a finite camera. Its center travels
        // around the drum and its apparent height contracts toward the silhouette.
        const distance=EYE-depth;
        const y=RADIUS*FOCAL*Math.sin(angle)/distance;
        const height=(EYE-1)*(EYE*depth-1)/(distance*distance);
        face.row.setAttribute('transform','translate(0 '+y.toFixed(2)+') scale(1 '+height.toFixed(4)+')');
        face.row.setAttribute('opacity',(.53+.47*height).toFixed(3));
      }
    }
    function shuffle(reel,keepVisible) {
      const digits=displayDigits([],10);
      if (keepVisible) {
        const previous=reel.order;
        const fixed=previous.map((digit,i)=>Math.cos((i-reel.position)*STEP)>1/EYE ? digit : null);
        const hidden=digits.filter(digit=>!fixed.includes(digit));
        reel.order=fixed.map(digit=>digit??hidden.shift());
      } else reel.order=digits;
      reel.faces.forEach(({glyph},i)=>{glyph.textContent=reel.order[i];});
    }
    function reset() {
      if (frame) cancelAnimationFrame(frame);
      frame=0;
      if (pending) { pending.resolve(false); pending=null; }
      host.dataset.spinning='false';
      host.dataset.restingDigits='';
      layout(2,false);
      for (const reel of reels) {
        shuffle(reel,false);
        position(reel,0);
        delete reel.group.dataset.centerDigit;
      }
      svg.setAttribute('aria-label','Two mechanical number reels ready to spin');
    }
    function checked(values) {
      if (!Array.isArray(values) || ![1,2,3].includes(values.length) || values.some(d=>!/^\d$/.test(String(d)))) {
        throw new Error('Expected one to three saved reel digits.');
      }
      return values.map(String);
    }
    function settle(reel,digit) {
      position(reel,reel.order.indexOf(digit));
      reel.group.dataset.centerDigit=digit;
    }
    function finish(digits) {
      host.dataset.spinning='false';
      host.dataset.restingDigits=digits.join('');
      svg.setAttribute('aria-label','Reels stopped on '+digits.join(', '));
    }
    function setRestingDigits(values) {
      if (pending || !values?.length) return;
      const digits=checked(values);
      if (host.dataset.restingDigits===digits.join('')) return;
      layout(digits.length,false);
      digits.forEach((digit,i)=>settle(reels[i],digit));
      finish(digits);
    }
    function prepareRoll(n) {
      if (!pending && n!==count && [1,2,3].includes(n)) layout(n,true);
    }
    function play(values,{onStop,onTick}={}) {
      if (pending) return pending.promise;
      const digits=checked(values);
      if (count!==digits.length) layout(digits.length,true);
      const drives=digits.map((digit,i)=>{
        const reel=reels[i],start=reel.position;
        shuffle(reel,true);
        delete reel.group.dataset.centerDigit;
        const target=reel.order.indexOf(digit);
        const distance=20+(target-start+10)%10;
        // Every drum starts on the same frame; only its braking and stop time differ.
        return {reel,start,distance,duration:FIRST_STOP_MS+i*STOP_STAGGER_MS,lastRow:Math.floor(start),stopped:false};
      });
      if (reducedMotion?.matches) {
        digits.forEach((digit,i)=>{settle(reels[i],digit); onStop?.(i);});
        finish(digits);
        return Promise.resolve(true);
      }
      host.dataset.restingDigits='';
      host.dataset.spinning='true';
      svg.setAttribute('aria-label','Number reels spinning');
      let resolve;
      const promise=new Promise(done=>{resolve=done;});
      pending={promise,resolve};
      const startTime=performance.now();
      let lastClick=startTime;
      function tick(now) {
        for (const [i,drive] of drives.entries()) {
          if (drive.stopped) continue;
          const t=Math.min(1,(now-startTime)/drive.duration);
          if (t===1) {
            settle(drive.reel,digits[i]);
            drive.stopped=true;
            onStop?.(i);
            continue;
          }
          const row=drive.start+drive.distance*reelTravel(t,.10,.76);
          position(drive.reel,row,t>.09 && t<.60);
          if (Math.floor(row)!==drive.lastRow && now-lastClick>=56) { onTick?.(i); lastClick=now; }
          drive.lastRow=Math.floor(row);
        }
        if (drives.some(d=>!d.stopped)) frame=requestAnimationFrame(tick);
        else { frame=0; pending=null; finish(digits); resolve(true); }
      }
      frame=requestAnimationFrame(tick);
      return promise;
    }
    reset();
    return {reset,setRestingDigits,prepareRoll,play};
  }
  return {create};
})();
