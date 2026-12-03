'use strict';

// The server supplies each digit. Only the throw's direction and energy are random here.
window.EventDeskSaikoroBoard = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const TAU = 2 * Math.PI;
  const UP = [0, 1, 0];
  const S = Math.sin(.72), C = Math.cos(.72); // Above the tray, looking toward its rear.
  const EYE = [0, S, C];
  const RADIUS = 81, FOOT = 256;
  // Outer lanes hold the original pair. The final die joins them in the center.
  const lanes = [[],[null,300,null],[186,null,414],[113,300,487]];
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const times = (a, s) => a.map(v => v * s);
  const plus = (a, b) => a.map((v, i) => v + b[i]);
  const minus = (a, b) => a.map((v, i) => v - b[i]);
  const unit = a => times(a, 1 / Math.hypot(...a));
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const LIGHT = unit([-.52,.86,.56]), HALF_LIGHT = unit(plus(LIGHT, EYE));

  function axisAngle(axis, angle) {
    return [...times(axis, Math.sin(angle/2)), Math.cos(angle/2)];
  }
  function multiply(a, b) {
    const v = a.slice(0,3), w = b.slice(0,3);
    return [...plus(plus(times(v,b[3]), times(w,a[3])), cross(v,w)), a[3]*b[3] - dot(v,w)];
  }
  function rotate(q, p) {
    const v = q.slice(0,3), t = times(cross(v,p),2);
    return plus(p, plus(times(t,q[3]), cross(v,t)));
  }
  function interpolate(a,b,t) {
    let cosine = dot(a,b);
    if (cosine < 0) { b = times(b,-1); cosine = -cosine; }
    if (cosine > .9995) return unit(plus(times(a,1-t),times(b,t)));
    const angle = Math.acos(Math.min(1,cosine));
    return times(plus(times(a,Math.sin((1-t)*angle)),times(b,Math.sin(t*angle))),1/Math.sin(angle));
  }

  // Pentagonal trapezohedron: two poles and a staggered ring. This latitude
  // makes each set of four vertices exactly coplanar, giving ten physical kite faces.
  const height = 1.12, c = Math.cos(Math.PI/5), latitude = height * (1-c)/(1+c);
  const vertices = Array.from({length:10}, (_,i) => [
    Math.sin(TAU*i/10), i % 2 ? -latitude : latitude, Math.cos(TAU*i/10)
  ]).concat([[0,height,0],[0,-height,0]]);
  const faces = Array.from({length:10}, (_,i) => {
    const ids = [i % 2 ? 11 : 10, i, (i+1)%10, (i+2)%10];
    const points = ids.map(index => vertices[index]);
    const center = times(points.reduce(plus), .25);
    let normal = unit(cross(minus(points[1],points[0]), minus(points[2],points[0])));
    if (dot(center,normal) < 0) normal = times(normal,-1);
    // Give every numbered kite the same engraving direction relative to its pole.
    const right = times(unit(minus(points[3],points[1])),i%2 ? 1 : -1), up = cross(normal,right);
    // Align the outward face normal with gravity's opposite, then rotate about
    // that vertical normal so its engraved numeral reads upright from the audience.
    const align = axisAngle(unit(cross(normal,UP)), Math.acos(dot(normal,UP)));
    const vertical = rotate(align,up);
    const resting = multiply(axisAngle(UP, Math.PI - Math.atan2(vertical[0],vertical[2])),align);
    // As on a physical D10, numbers on opposite faces sum to nine.
    const digit = [0,2,4,6,8,9,7,5,3,1][i];
    return {digit,ids,center,normal,right,up,resting};
  }).sort((a,b) => a.digit-b.digit);

  function node(tag, attrs, parent) {
    const n = document.createElementNS(NS,tag);
    for (const [k,v] of Object.entries(attrs)) n.setAttribute(k,v);
    parent.append(n);
    return n;
  }
  function gradient(defs, tag, id, attrs, stops) {
    const g = node(tag,{id,...attrs},defs);
    return stops.map(([offset,color,opacity=1]) => node('stop',{
      offset,'stop-color':color,'stop-opacity':opacity
    },g));
  }
  let nextId = 0;
  function create(host,reducedMotion) {
    const uid = 'sai-die-' + (++nextId) + '-';
    const paint = key => 'url(#' + uid + key + ')';
    host.replaceChildren();
    const svg = node('svg',{viewBox:'0 0 600 324',width:'100%',height:'100%',role:'img',
      'aria-label':'Ten-sided dice'},host);
    const defs = node('defs',{},svg);
    gradient(defs,'linearGradient',uid+'gilt',{x1:'0%',y1:'0%',x2:'81%',y2:'100%'},[
      ['0%','#7f380d'],['20%','#ffd068'],['36%','#fff7c8'],['51%','#cf7d22'],['74%','#ffdc81'],['100%','#834314']
    ]);
    gradient(defs,'linearGradient',uid+'engraving',{x1:'0%',y1:'0%',x2:'18%',y2:'100%'},[
      ['0%','#fffdf1'],['32%','#fff3b8'],['65%','#ffd16b'],['100%','#f1ad43']
    ]);
    gradient(defs,'radialGradient',uid+'coat',{cx:'28%',cy:'12%',r:'94%'},[
      ['0%','#e3f6ff',.88],['16%','#71c7ff',.60],['48%','#36aaff',.16],['100%','#69bcff',0]
    ]);
    gradient(defs,'radialGradient',uid+'shadow',{},[
      ['0%','#07091b',.94],['42%','#10122a',.60],['100%','#142037',0]
    ]);
    gradient(defs,'radialGradient',uid+'contact',{},[
      ['0%','#ffd47d',0],['62%','#ffcf74',0],['78%','#ffdc91',.75],['88%','#91efff',.4],['100%','#45bfff',0]
    ]);
    const shadows = node('g',{},svg);
    const dice = Array.from({length:3}, (_,i) => {
      const shadow = node('ellipse',{fill:paint('shadow')},shadows);
      const core = node('ellipse',{fill:paint('shadow')},shadows);
      const contact = node('ellipse',{fill:paint('contact'),opacity:0,'data-floor-impact':i},shadows);
      const body = node('g',{'data-saikoro-die':i},svg);
      const sides = faces.map((face,digit) => {
        const gradientId = 'enamel-'+i+'-'+digit;
        const stops = gradient(defs,'linearGradient',uid+gradientId,{x1:'12%',y1:'2%',x2:'80%',y2:'100%'},[
          ['0%','#368edb'],['37%','#164a91'],['100%','#050f35']
        ]);
        const group = node('g',{'data-face-digit':digit},body);
        const edge = node('polygon',{fill:paint(gradientId),stroke:'#ae701f','stroke-width':4.5,'stroke-linejoin':'round'},group);
        const trim = node('g',{},group);
        const coat = node('polygon',{fill:paint('coat')},trim);
        const bevels = face.ids.map(()=>node('polygon',{fill:paint('gilt'),stroke:'#935817','stroke-width':.38,'stroke-linejoin':'round'},trim));
        const etch = node('polygon',{fill:'none',stroke:'#ffe8ab','stroke-opacity':'.76','stroke-width':.75,'stroke-linejoin':'round'},group);
        const mark = node('g',{},group);
        const num = node('text',{'font-family':'Georgia, "Times New Roman", serif','font-size':.72,transform:'scale(1.04 1.32)',
          'font-weight':700,'text-anchor':'middle','dominant-baseline':'central',fill:paint('engraving'),
          stroke:'#604019','stroke-width':.028,'paint-order':'stroke fill'},mark);
        num.textContent = String(digit);
        if (digit === 6 || digit === 9) node('path',{d:'M-.11 .39h.22',stroke:'#f9d47f','stroke-width':.025},mark);
        return {stops,group,edge,coat,bevels,etch,mark};
      });
      // Slightly different azimuths show the depth even when both dice land on the same digit.
      const resting = faces.map(face=>multiply(axisAngle(UP,[-.20,.04,.18][i]),face.resting));
      return {body,shadow,core,contact,sides,resting,x:lanes[3][i],q:resting[[2,5,7][i]],radius:RADIUS};
    });
    let frame = 0, pending = null;
    let prepFrame = 0, preparedCount = 0;
    const project = p => [p[0],p[2]*S-p[1]*C];
    function draw(die, q, x, jump, depth=0, impactAge=1, radius=RADIUS) {
      die.x = x; die.q = q; die.radius = radius;
      const scale=radius/RADIUS;
      const rotated = vertices.map(p => rotate(q,p));
      // Keep the lowest actual vertex touching the tray on each impact.
      const lift = -Math.min(...rotated.map(p => p[1])) * radius;
      const floor = FOOT - RADIUS*.46*S + depth;
      const cy = floor - (lift+jump)*C;
      const screen = p => [x+p[0]*radius,cy+(p[2]*S-p[1]*C)*radius];
      const xy = rotated.map(screen);
      const positions = pts => pts.map(p => p.map(v => v.toFixed(2)).join(',')).join(' ');
      if (impactAge >= 0 && impactAge < 1) {
        die.contact.setAttribute('cx',x);
        die.contact.setAttribute('cy',floor+6);
        die.contact.setAttribute('rx',(74+30*impactAge)*scale);
        die.contact.setAttribute('ry',(17+9*impactAge)*scale);
        die.contact.setAttribute('opacity',.68*(1-impactAge)**2);
      } else {
        die.contact.setAttribute('opacity',0);
      }
      for (const [shape,spread,opacity] of [[die.shadow,1,.92],[die.core,.56,.82]]) {
        shape.setAttribute('cx',x + (12+jump*.23)*spread);
        shape.setAttribute('cy',floor+4);
        shape.setAttribute('rx',(79+jump*.15)*spread*scale);
        shape.setAttribute('ry',(24+jump*.1)*spread*scale);
        shape.setAttribute('opacity',opacity/(1+jump*.012));
      }
      faces.forEach((face,digit) => {
        const normal=rotate(q,face.normal), {group,edge,coat,bevels,etch,mark,stops}=die.sides[digit];
        const visible=dot(normal,EYE)>.001;
        group.setAttribute('visibility',visible?'visible':'hidden');
        if (!visible) return;
        const faceCenter=rotate(q,face.center), center=screen(faceCenter);
        const corners=face.ids.map(i=>xy[i]), rim=positions(corners);
        edge.setAttribute('points',rim);
        const inner=corners.map(p=>plus(center,times(minus(p,center),.921)));
        const inset=positions(inner);
        coat.setAttribute('points',inset);
        etch.setAttribute('points',inset);
        bevels.forEach((band,i)=>{
          const j=(i+1)%4;
          band.setAttribute('points',positions([corners[i],corners[j],inner[j],inner[i]]));
          // Each bevel reflects the marquee differently as it turns past the stage lights.
          const lip=unit(minus(plus(rotated[face.ids[i]],rotated[face.ids[j]]),times(faceCenter,2)));
          band.setAttribute('opacity',.61+.39*Math.max(0,dot(lip,LIGHT)));
        });
        const light=Math.max(0,dot(normal,LIGHT)), glint=Math.pow(Math.max(0,dot(normal,HALF_LIGHT)),11);
        const topLight=Math.max(0,normal[1]);
        coat.setAttribute('opacity',.24+.37*light+.30*glint);
        mark.setAttribute('opacity',.58+.42*topLight**2);
        for (const [index, rgb] of [[0,[16+32*light+70*glint,56+93*light+56*glint,122+90*light+34*glint]],
          [1,[8+11*light+21*glint,27+60*light+38*glint,78+110*light+40*glint]],
          [2,[3+5*light,12+19*light,37+56*light]]]) {
          stops[index].setAttribute('stop-color','rgb('+rgb.map(Math.round).join(',')+')');
        }
        const a=times(project(rotate(q,face.right)),radius);
        const b=times(project(rotate(q,face.up)),-radius);
        mark.setAttribute('transform','matrix('+[...a,...b,...center].map(v=>v.toFixed(3)).join(' ')+')');
      });
    }
    function hide(die,hidden) {
      die.shown=!hidden;
      for (const part of [die.body,die.shadow,die.core,die.contact]) part.setAttribute('visibility',hidden?'hidden':'visible');
    }
    function stopPreparation() {
      if (prepFrame) cancelAnimationFrame(prepFrame);
      prepFrame=0;
    }
    function cancel() {
      stopPreparation();
      if (frame) cancelAnimationFrame(frame);
      frame=0;
      if (pending) { pending.resolve(false); pending=null; }
      host.dataset.rolling='false';
    }
    function arrange(count) {
      const positions=[];
      dice.forEach((die,i)=>{
        const x=lanes[count][i];
        if (x!==null) positions.push({die,x,radius:count===3?68:RADIUS,startX:die.shown?die.x:x,startRadius:die.shown?die.radius:0});
        if (x===null || !die.shown) delete die.body.dataset.topDigit;
        hide(die,x===null);
      });
      preparedCount=count;
      return positions;
    }
    function place(digits, confirmed) {
      stopPreparation();
      arrange(digits.length).forEach(({die,x,radius},i)=>{
        delete die.body.dataset.topDigit;
        draw(die,die.resting[Number(digits[i])],x,0,0,1,radius);
        if (confirmed) die.body.dataset.topDigit=String(digits[i]);
      });
      host.dataset.restingDigits=confirmed?digits.join(''):'';
      svg.setAttribute('aria-label',confirmed?'Dice landed on '+digits.join(', '):'Two ten-sided dice ready to roll');
    }
    function reset() { cancel(); place([2,7],false); }
    function fitProgress(elapsed) {
      const t=Math.max(0,Math.min(1,elapsed/300));
      return t*t*(3-2*t);
    }
    function prepareRoll(count) {
      if (pending || count===preparedCount || ![1,2,3].includes(count)) return;
      stopPreparation();
      const positions=arrange(count), start=performance.now();
      function tick(stamp) {
        const f=reducedMotion?.matches?1:fitProgress(stamp-start);
        positions.forEach(({die,startX,x,startRadius,radius})=>
          draw(die,die.q,startX+(x-startX)*f,0,0,1,startRadius+(radius-startRadius)*f));
        prepFrame=f<1?requestAnimationFrame(tick):0;
      }
      tick(start);
    }
    function validated(digits) {
      if (!Array.isArray(digits) || digits.length<1 || digits.length>3 ||
          !digits.every(d => /^[0-9]$/.test(String(d)))) throw new Error('Expected one to three saved dice digits.');
      return digits.map(String);
    }
    function setRestingDigits(values) {
      if (pending) return;
      if (!values?.length) { if (host.dataset.restingDigits) reset(); return; }
      const digits=validated(values);
      if (host.dataset.restingDigits!==digits.join('')) place(digits,true);
    }
    function play(values,{onImpact}={}) {
      if (pending) return pending.promise;
      const digits=validated(values);
      stopPreparation();
      if (reducedMotion?.matches) { place(digits,true); return Promise.resolve(true); }
      const start=performance.now();
      const shots=arrange(digits.length).map((lane,i)=>{
        const die=lane.die, sign=i%2?-1:1;
        delete die.body.dataset.topDigit;
        return {...lane,initial:die.q,target:die.resting[Number(digits[i])],
          axis:unit([sign*(.55+Math.random()*.5),Math.random()*.9-.45,.34+Math.random()*.5]),
          crossAxis:unit([Math.random()*.6-.3,sign*(.6+Math.random()*.4),-.65]),
          reach:(Math.random()*.35+.7)*sign*(digits.length===3?9:27), duration:1640+Math.random()*170, impact:0,
          turns:1+Math.floor(Math.random()*2), peak:75+Math.random()*18};
      });
      host.dataset.restingDigits='';
      host.dataset.rolling='true';
      svg.setAttribute('aria-label','Dice rolling');
      let resolve;
      const promise=new Promise(done=>{resolve=done;});
      pending={promise,resolve};
      // Successive parabolic flights lose height and angular speed at each impact.
      const contacts=[0,.46,.735,.895,1], energy=[1,.34,.104,.024], spin=[0,.61,.875,.977,1];
      function tick(stamp) {
        let finished=true;
        for (const shot of shots) {
          const t=Math.min(1,Math.max(0,(stamp-start)/shot.duration));
          let hop=0;
          while (hop<energy.length-1 && t>=contacts[hop+1]) hop++;
          const u=(t-contacts[hop])/(contacts[hop+1]-contacts[hop]);
          const arc=4*u*(1-u), travel=spin[hop]+(spin[hop+1]-spin[hop])*u;
          const base=interpolate(shot.initial,shot.target,travel);
          const rotation=multiply(axisAngle(shot.crossAxis,TAU*travel),
            multiply(axisAngle(shot.axis,TAU*shot.turns*travel),base));
          const f=fitProgress(stamp-start);
          draw(shot.die,rotation,shot.startX+(shot.x-shot.startX)*f+shot.reach*Math.sin(Math.PI*travel),
            shot.peak*energy[hop]*arc, -9*Math.sin(Math.PI*travel), (t-contacts[1])*shot.duration/170,
            shot.startRadius+(shot.radius-shot.startRadius)*f);
          const impacts=t===1?energy.length:hop;
          if (impacts>shot.impact) { shot.impact=impacts; onImpact?.(impacts-1); }
          if (t<1) finished=false;
        }
        if (!finished) { frame=requestAnimationFrame(tick); return; }
        frame=0; pending=null;
        host.dataset.rolling='false'; place(digits,true); resolve(true);
      }
      frame=requestAnimationFrame(tick);
      return promise;
    }
    reset();
    return {reset,setRestingDigits,prepareRoll,play};
  }
  return {create};
})();
