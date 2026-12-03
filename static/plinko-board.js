'use strict';

// Geometry uses the SVG's coordinate system for the visible hardware, contacts and landing.
window.EventDeskPlinkoBoard = (() => {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const WIDTH = 700;
  const HEIGHT = 730;
  const CENTER = WIDTH / 2;
  const START_Y = 160;
  const QUICK_START_Y = 194;
  const PEG_RADIUS = 7.05;
  const BALL_RADIUS = 12.9;
  const MAGAZINE_CAPACITY = 7;
  const PEG_Y = [205, 251, 297, 343, 389, 435, 481, 523, 565];
  const BIN_TOP = 591;
  const BIN_BOTTOM = 669;
  const BIN_LANDING = 620;
  const COLORS = ['#366eff', '#05c9ff', '#1bea8d', '#9dde16', '#ffd538',
    '#ff7427', '#ff3c61', '#ff49cf', '#ce52ff', '#8669ff'];
  const NEON_RAIL = 'M156 138 L143 204 L151 234 L128 288 L139 319 L118 366 L127 407 L104 448 L116 487 L91 531 L99 562 L84 591 M544 138 L557 204 L549 234 L572 288 L561 319 L582 366 L573 407 L596 448 L584 487 L609 531 L601 562 L616 591';
  let cabinetCount = 0;

  const artwork = `
    <svg class="plinko-playfield" viewBox="0 0 ${WIDTH} ${HEIGHT}">
      <defs>
        <linearGradient id="plinko-art-gold-edge" x1="0" x2="1" y1="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="#fff8cf"/><stop offset=".12" stop-color="#ffc75a"/>
          <stop offset=".26" stop-color="#93440b"/><stop offset=".37" stop-color="#fff1b3"/>
          <stop offset=".41" stop-color="#fffce6"/><stop offset=".45" stop-color="#ffce56"/>
          <stop offset=".52" stop-color="#8a3906"/><stop offset=".7" stop-color="#ffbe4b"/>
          <stop offset=".76" stop-color="#ffe597"/><stop offset=".86" stop-color="#632903"/>
          <stop offset=".94" stop-color="#d8862d"/><stop offset="1" stop-color="#fff2a4"/>
        </linearGradient>
        <linearGradient id="plinko-art-gold-face" x1="0" x2="1" y1="0" y2=".38" gradientUnits="objectBoundingBox">
          <stop stop-color="#a84d0a"/><stop offset=".08" stop-color="#ffda72"/>
          <stop offset=".14" stop-color="#fff6c6"/><stop offset=".18" stop-color="#fffbea"/>
          <stop offset=".24" stop-color="#d58921"/><stop offset=".36" stop-color="#642605"/>
          <stop offset=".48" stop-color="#ffeaa0"/><stop offset=".52" stop-color="#fff7c7"/>
          <stop offset=".58" stop-color="#ffc833"/><stop offset=".69" stop-color="#a54c04"/>
          <stop offset=".8" stop-color="#fff6b3"/><stop offset=".89" stop-color="#be640c"/>
          <stop offset="1" stop-color="#602805"/>
        </linearGradient>
        <linearGradient id="plinko-art-depth" x1="0" x2="1" y1="1" y2="0" gradientUnits="objectBoundingBox">
          <stop stop-color="#0c1028"/><stop offset=".37" stop-color="#311b2c"/>
          <stop offset=".62" stop-color="#722b10"/><stop offset=".79" stop-color="#ca7629"/>
          <stop offset="1" stop-color="#2c1430"/>
        </linearGradient>
        <linearGradient id="plinko-art-rail" x1="0" x2="1" y1="0" y2=".17" gradientUnits="objectBoundingBox">
          <stop stop-color="#582102"/><stop offset=".17" stop-color="#fff0a5"/>
          <stop offset=".32" stop-color="#e88925"/><stop offset=".53" stop-color="#6d2a04"/>
          <stop offset=".73" stop-color="#e3a239"/><stop offset=".9" stop-color="#ffeaa2"/>
          <stop offset="1" stop-color="#8c3c05"/>
        </linearGradient>
        <linearGradient id="plinko-art-bumper" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="#fff4a0"/><stop offset=".19" stop-color="#c07818"/>
          <stop offset=".39" stop-color="#673005"/><stop offset=".54" stop-color="#f7b62c"/>
          <stop offset=".73" stop-color="#a45106"/><stop offset=".85" stop-color="#261429"/>
          <stop offset="1" stop-color="#0b0d24"/>
        </linearGradient>
        <linearGradient id="plinko-art-letters" x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="#fffef1"/><stop offset=".29" stop-color="#fff199"/>
          <stop offset=".48" stop-color="#ffcf52"/><stop offset=".51" stop-color="#ed9b19"/>
          <stop offset=".78" stop-color="#ef8b0b"/><stop offset="1" stop-color="#fff2a2"/>
        </linearGradient>
        <linearGradient id="plinko-art-marquee-face" x1="0" y1="0" x2=".2" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="#5f46bb"/><stop offset=".15" stop-color="#263e8f"/>
          <stop offset=".49" stop-color="#0b1452"/><stop offset=".8" stop-color="#210e49"/>
          <stop offset="1" stop-color="#07112b"/>
        </linearGradient>
        <linearGradient id="plinko-art-metal-reflection" x1="0" x2="1" y1="0" y2=".23" gradientUnits="objectBoundingBox">
          <stop stop-color="#fff1a1" stop-opacity="0"/><stop offset=".15" stop-color="#fff3b0" stop-opacity=".78"/>
          <stop offset=".25" stop-color="#fffdf3"/><stop offset=".46" stop-color="#ffd157" stop-opacity=".05"/>
          <stop offset=".67" stop-color="#fff6be" stop-opacity="0"/><stop offset=".84" stop-color="#fffdf2" stop-opacity=".87"/>
          <stop offset="1" stop-color="#ffe093" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="plinko-art-heading-rim" x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="#ff8aa4"/><stop offset=".16" stop-color="#fbd660"/>
          <stop offset=".38" stop-color="#fff4a5"/><stop offset=".53" stop-color="#a45806"/>
          <stop offset=".70" stop-color="#fff2a5"/><stop offset=".85" stop-color="#e38635"/>
          <stop offset="1" stop-color="#ecd276"/>
        </linearGradient>
        <radialGradient id="plinko-art-field" cx=".51" cy=".86" r=".83">
          <stop stop-color="#2986fb"/><stop offset=".34" stop-color="#133fae"/>
          <stop offset=".63" stop-color="#111f77"/><stop offset=".86" stop-color="#1a144a"/>
          <stop offset="1" stop-color="#060a29"/>
        </radialGradient>
        <radialGradient id="plinko-art-field-vignette" cx=".5" cy=".54" r=".63">
          <stop offset=".35" stop-color="#040521" stop-opacity="0"/>
          <stop offset=".73" stop-color="#050827" stop-opacity=".23"/>
          <stop offset="1" stop-color="#03041a" stop-opacity=".92"/>
        </radialGradient>
        <linearGradient id="plinko-art-glass-top" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="#b4baff" stop-opacity=".64"/><stop offset=".16" stop-color="#4d69f7" stop-opacity=".14"/>
          <stop offset=".64" stop-color="#3f4ef0" stop-opacity="0"/><stop offset="1" stop-color="#243eff" stop-opacity=".03"/>
        </linearGradient>
        <linearGradient id="plinko-art-beam" x1="0" y1="1" x2=".15" y2="0" gradientUnits="objectBoundingBox">
          <stop stop-color="#b3edff" stop-opacity=".5"/><stop offset=".68" stop-color="#536fff" stop-opacity=".18"/>
          <stop offset="1" stop-color="#374aff" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="plinko-art-neon" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="#ff74f8"/><stop offset=".28" stop-color="#ff3fbe"/>
          <stop offset=".47" stop-color="#d953ff"/><stop offset=".62" stop-color="#9560ff"/>
          <stop offset=".81" stop-color="#59e9ff"/><stop offset="1" stop-color="#25a6ff"/>
        </linearGradient>
        <radialGradient id="plinko-art-bulb">
          <stop stop-color="#fff"/><stop offset=".54" stop-color="#ffffef"/>
          <stop offset=".78" stop-color="#ffe791"/><stop offset="1" stop-color="#ff9d26"/>
        </radialGradient>
        <radialGradient id="plinko-art-lamp-halo">
          <stop stop-color="#fffce3" stop-opacity=".9"/><stop offset=".39" stop-color="#ffcf6b" stop-opacity=".43"/>
          <stop offset="1" stop-color="#fe7333" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="plinko-art-marquee-halo">
          <stop stop-color="#fff7c8" stop-opacity=".9"/><stop offset=".34" stop-color="#ffb577" stop-opacity=".51"/>
          <stop offset=".66" stop-color="#ff78a7" stop-opacity=".19"/><stop offset="1" stop-color="#ff4fb0" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="plinko-art-peg" cx=".32" cy=".23" r=".91">
          <stop stop-color="#fffefa"/><stop offset=".19" stop-color="#fff0ad"/>
          <stop offset=".42" stop-color="#f6bc61"/><stop offset=".54" stop-color="#b86d21"/>
          <stop offset=".7" stop-color="#632903"/><stop offset=".9" stop-color="#e3a64e"/>
          <stop offset="1" stop-color="#eec86f"/>
        </radialGradient>
        <radialGradient id="plinko-art-ball" cx=".34" cy=".25" r=".79">
          <stop stop-color="#fff"/><stop offset=".12" stop-color="#fffbd9"/>
          <stop offset=".28" stop-color="#ffed8a"/><stop offset=".49" stop-color="#ffc52a"/>
          <stop offset=".69" stop-color="#d27c09"/><stop offset=".81" stop-color="#a74b08"/>
          <stop offset=".92" stop-color="#ffb62a"/><stop offset="1" stop-color="#fff1a9"/>
        </radialGradient>
        <radialGradient id="plinko-art-floor-shadow">
          <stop stop-color="#100a22" stop-opacity=".91"/><stop offset=".64" stop-color="#110c2b" stop-opacity=".67"/>
          <stop offset="1" stop-color="#151136" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="plinko-art-bin-halo">
          <stop stop-color="#fff4c9" stop-opacity=".93"/><stop offset=".62" stop-color="#ffdf8d" stop-opacity=".45"/>
          <stop offset="1" stop-color="#fff0b7" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="plinko-art-slot-shade" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="#060b3a" stop-opacity=".72"/><stop offset=".37" stop-color="#0d1c54" stop-opacity=".55"/>
          <stop offset=".76" stop-color="#152c64" stop-opacity=".07"/><stop offset=".93" stop-color="#091239" stop-opacity=".44"/>
          <stop offset="1" stop-color="#06122c" stop-opacity=".83"/>
        </linearGradient>
        <linearGradient id="plinko-art-slot-sheen" x1="0" y1="0" x2=".9" y2="1" gradientUnits="objectBoundingBox">
          <stop stop-color="#e8fbff" stop-opacity=".01"/><stop offset=".2" stop-color="#ebfcff" stop-opacity=".58"/>
          <stop offset=".4" stop-color="#8ae9ff" stop-opacity=".14"/><stop offset=".53" stop-color="#e3faff" stop-opacity=".03"/>
          <stop offset="1" stop-color="#b8f4ff" stop-opacity=".62"/>
        </linearGradient>
        <filter id="plinko-art-glow" color-interpolation-filters="sRGB" x="-55%" width="210%" y="-55%" height="210%">
          <feGaussianBlur stdDeviation="5" result="soft"/>
          <feMerge><feMergeNode in="soft"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
        <filter id="plinko-art-ball-shine" color-interpolation-filters="sRGB" x="-55%" width="210%" y="-55%" height="225%">
          <feDropShadow dx="1.8" dy="3.3" stdDeviation="1.6" flood-color="#180b30" flood-opacity=".86"/>
          <feDropShadow dx="0" dy="0" stdDeviation="2.5" flood-color="#ffdd53" flood-opacity=".55"/>
        </filter>
        <filter id="plinko-art-neon-bloom" color-interpolation-filters="sRGB" x="-30%" width="160%" y="-12%" height="124%">
          <feGaussianBlur stdDeviation="5.3"/>
        </filter>
        <filter id="plinko-art-letter-bloom" color-interpolation-filters="sRGB" x="-15%" width="130%" y="-55%" height="210%">
          <feDropShadow dx="0" dy="0" stdDeviation="4.4" flood-color="#ffad30" flood-opacity=".93"/>
          <feDropShadow dx="0" dy="2.5" stdDeviation="1.3" flood-color="#772805" flood-opacity=".78"/>
        </filter>
        <clipPath id="plinko-art-field-clip"><path d="M154 117 Q350 92 546 117 L620 675 H80 Z"/></clipPath>
        <path id="plinko-art-arc" d="M87 103 Q350 69 613 103"/>
      </defs>

      <g aria-hidden="true">
        <ellipse cx="354" cy="698" rx="347" ry="30" fill="url(#plinko-art-floor-shadow)"/>
        <path d="M125 115 Q343 80 563 111 L589 131 L686 656 Q691 672 666 691 L58 691 Q41 688 48 664Z"
          fill="url(#plinko-art-depth)" stroke="#51230e" stroke-width="3"/>
        <path d="M548 112 L587 131 L683 655 L653 674 Z" fill="url(#plinko-art-depth)" stroke="#e28a36" stroke-width="2"/>
        <path d="M570 123 L665 655" fill="none" stroke="#f2a954" stroke-width="1.7" opacity=".8"/>
        <path d="M576 137 L670 653 L661 658 L566 137Z" fill="url(#plinko-art-metal-reflection)" opacity=".5"/>
        <path d="M130 114 Q350 85 570 114 L659 653 Q667 674 640 685 L60 685 Q33 677 41 652Z"
          fill="url(#plinko-art-gold-edge)" stroke="#fff3af" stroke-width="2"/>
        <path d="M143 117 Q350 94 557 117 L634 670 H66Z"
          fill="#1b163d" stroke="#783905" stroke-width="3"/>
        <path d="M154 117 Q350 92 546 117 L620 675 H80 Z" fill="url(#plinko-art-field)"/>
        <g clip-path="url(#plinko-art-field-clip)">
          <path d="M143 120 H557 V674 H143Z" fill="url(#plinko-art-glass-top)"/>
          <path d="M84 630 L263 182 L122 665ZM184 671 L329 383 L235 669ZM305 680 L265 362 L344 668ZM380 683 L490 278 L413 669ZM532 673 L449 281 L577 681ZM607 656 L531 229 L635 665Z"
            fill="url(#plinko-art-beam)"/>
          <path d="M112 645 L289 215M199 643 L350 450M391 642 L571 225M567 649 L502 333" fill="none" stroke="#5f92ff" stroke-opacity=".23" stroke-width="3"/>
          <path d="M168 119 L533 119 L578 369 L169 188Z" fill="#dce3ff" opacity=".055"/>
          <path d="M152 128 Q350 105 548 128 L555 145 Q350 123 145 145 Z" fill="#040a2d" opacity=".65"/>
          <circle cx="207" cy="151" r="5" fill="#c8efff" filter="url(#plinko-art-glow)"/>
          <circle cx="494" cy="151" r="5" fill="#ffb4fa" filter="url(#plinko-art-glow)"/>
          <path d="M194 153 L167 330 L240 160Z" fill="url(#plinko-art-beam)" opacity=".38"/>
          <path d="M484 153 L541 353 L507 157Z" fill="url(#plinko-art-beam)" opacity=".34"/>
          <path d="M155 130 Q350 107 545 130 L620 675 H80Z" fill="url(#plinko-art-field-vignette)"/>
          <path d="M166 145 L92 618 M534 145 L610 618" fill="none" stroke="#050721" stroke-width="11" opacity=".57"/>
          <path d="M173 169 L102 592 M526 169 L598 592" fill="none" stroke="url(#plinko-art-neon)" stroke-width="2" opacity=".54"/>
        </g>
        <path d="M132 122 L149 129 L76 660 L49 660 ZM568 122 L551 129 L624 660 L651 660 Z"
          fill="url(#plinko-art-rail)" stroke="#ffe5a1" stroke-width="1.65"/>
        <path d="M140 124 L62 653 M560 124 L638 653" fill="none" stroke="#552804" stroke-width="17"/>
        <path d="M140 124 L62 653 M560 124 L638 653" fill="none" stroke="#d78d28" stroke-width="12"/>
        <path d="M132 127 L53 648 M566 128 L647 648" fill="none" stroke="url(#plinko-art-metal-reflection)" stroke-width="3.2"/>
        <path d="${NEON_RAIL}"
          fill="none" stroke="#2d103e" stroke-width="12" stroke-linejoin="round" stroke-linecap="round"/>
        <path class="plinko-neon-core" d="${NEON_RAIL}"
          fill="none" stroke="url(#plinko-art-neon)" stroke-width="16" stroke-linejoin="round" stroke-linecap="round" filter="url(#plinko-art-neon-bloom)"/>
        <path class="arcade-neon" d="${NEON_RAIL}"
          fill="none" stroke="url(#plinko-art-neon)" stroke-width="6.4" stroke-linejoin="round" stroke-linecap="round"/>
        <path d="${NEON_RAIL}"
          fill="none" stroke="#fff5ff" stroke-width="2.3" stroke-linejoin="round" stroke-linecap="round" opacity=".91"/>
        <g class="plinko-frame-lights"></g>
        <g class="plinko-legacy-launcher">
        <path d="M292 114 L306 166 Q309 188 329 188 H371 Q392 188 394 166 L408 114Z"
          fill="url(#plinko-art-gold-face)" stroke="#ffe391" stroke-width="2"/>
        <path d="M306 121 L319 168 Q322 177 332 177 H368 Q379 177 382 168 L394 121Z"
          fill="#56264d" stroke="#ffb84a" stroke-width="2"/>
        <path d="M316 129 L326 163 Q330 171 338 171 H362 Q370 171 374 163 L384 129Z"
          fill="#1c204f"/>
        <path d="M326 164 Q331 172 339 172 H361 Q369 172 374 164" fill="none" stroke="#fff399" stroke-width="3" filter="url(#plinko-art-glow)"/>
        </g>
      </g>

      <g class="plinko-pegs" aria-hidden="true"></g>
      <g class="plinko-slots" role="list" aria-label="Display digits"></g>

      <g aria-hidden="true">
        <path d="M37 651 Q39 672 350 672 Q658 672 663 651 L685 665 L684 687 Q681 708 350 711 Q21 707 17 687 L17 665Z"
          fill="url(#plinko-art-bumper)" stroke="#8a4208" stroke-width="2"/>
        <path d="M17 665 Q29 688 350 689 Q677 688 685 665 Q674 654 656 650 Q647 674 350 675 Q46 673 43 650 Q25 654 17 665Z"
          fill="url(#plinko-art-gold-face)" stroke="#fff1a5" stroke-width="2"/>
        <path d="M18 671 Q43 693 350 694 Q662 693 684 671" fill="none" stroke="#ffcd4d" stroke-width="2"/>
        <path d="M27 672 Q77 693 350 692 Q613 691 675 674" fill="none" stroke="url(#plinko-art-metal-reflection)" stroke-width="4"/>
        <g class="plinko-base-lights"></g>
        <g class="plinko-original-marquee">
        <path d="M49 43 Q71 17 350 14 Q625 17 653 44 Q678 59 667 94 L651 137 Q640 154 612 147 Q349 116 91 148 Q65 152 54 135 L38 94 Q26 61 49 43Z"
          transform="translate(4 9)" fill="url(#plinko-art-depth)" stroke="#481f09" stroke-width="2"/>
        <path d="M56 31 Q85 12 350 10 Q615 12 645 31 Q671 43 673 73 L658 113 Q652 141 622 137 Q350 106 78 137 Q49 141 42 113 L27 73 Q30 43 56 31Z"
          fill="url(#plinko-art-heading-rim)" stroke="#ffeab2" stroke-width="2"/>
        <path d="M64 41 Q94 23 350 21 Q607 23 636 41 Q655 52 658 71 L645 108 Q640 129 617 125 Q350 95 83 125 Q59 129 55 108 L42 71 Q46 52 64 41Z"
          fill="url(#plinko-art-marquee-face)" stroke="#ffda6d" stroke-width="2.5"/>
        <path d="M40 63 Q43 45 69 36 Q121 16 350 16 Q561 16 626 33" fill="none"
          stroke="url(#plinko-art-metal-reflection)" stroke-width="4" stroke-linecap="round"/>
        <path d="M90 124 Q350 94 610 124" fill="none" stroke="url(#plinko-art-metal-reflection)" stroke-width="3.2"/>
        <path d="M51 72 Q67 40 350 36 Q635 40 649 72M61 107 Q350 72 639 107" fill="none" stroke="#f75b98" stroke-opacity=".76" stroke-width="3" filter="url(#plinko-art-glow)"/>
        <path d="M51 72 Q67 40 350 36 Q635 40 649 72M61 107 Q350 72 639 107" fill="none" stroke="#ffbcaf" stroke-opacity=".73" stroke-width="1"/>
        <g class="plinko-marquee-lights"></g>
        <text class="plinko-marquee-title" fill="url(#plinko-art-letters)" stroke="#743105" stroke-width="4" transform="translate(0 4)"><textPath href="#plinko-art-arc" startOffset="50%" text-anchor="middle">PLINKO</textPath></text>
        <text class="plinko-marquee-title" fill="url(#plinko-art-letters)" stroke="#fff5ae" stroke-width="1.65" filter="url(#plinko-art-letter-bloom)"><textPath href="#plinko-art-arc" startOffset="50%" text-anchor="middle">PLINKO</textPath></text>
        </g>
      </g>
      <!-- Quick Plinko marquee -->
      <polyline class="plinko-ball-trail" fill="none" stroke="#ffc647" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round"
        filter="url(#plinko-art-glow)" aria-hidden="true"/>
      <circle class="plinko-ball" r="${BALL_RADIUS}" visibility="hidden" fill="url(#plinko-art-ball)"
        stroke="#fff3a2" stroke-width="1" filter="url(#plinko-art-ball-shine)" aria-hidden="true"/>
    </svg>`;

  const quickMarquee = `
    <defs>
      <path id="plinko-art-fan" d="M17 99C25 33 177 5 350 5S675 33 683 99C688 122 669 151 647 167Q350 127 53 167C31 151 12 122 17 99Z"/>
      <clipPath id="plinko-art-fan-mask"><use href="#plinko-art-fan" transform="translate(14 9) scale(.96 .91)"/></clipPath>
      <path id="plinko-art-quick-title" d="M91 117Q350 51 609 117"/>
      <pattern id="plinko-art-letter-bulbs" width="11" height="11" patternUnits="userSpaceOnUse">
        <circle cx="5.5" cy="5.5" r="4.4" fill="#fff07b" opacity=".75"/><circle cx="5.5" cy="5.5" r="2.4" fill="#fffde9"/>
      </pattern>
      <linearGradient id="plinko-art-launcher-glass" x2="0" y2="1" gradientUnits="objectBoundingBox">
        <stop stop-color="#72dfff" stop-opacity=".7"/><stop offset=".19" stop-color="#16498b"/>
        <stop offset=".45" stop-color="#091736"/><stop offset=".82" stop-color="#0e3061"/>
        <stop offset="1" stop-color="#47b9e9" stop-opacity=".76"/>
      </linearGradient>
      <clipPath id="plinko-art-magazine-window">
        <rect x="167" y="157" width="388" height="46" rx="20"/>
        <circle cx="350" cy="177" r="46"/>
      </clipPath>
      <radialGradient id="plinko-art-launcher-well" cx=".49" cy=".69" r=".72">
        <stop stop-color="#6d2b05"/><stop offset=".59" stop-color="#1b0802"/>
        <stop offset=".82" stop-color="#120500"/><stop offset="1" stop-color="#c37b25"/>
      </radialGradient>
      <radialGradient id="plinko-art-neon-fan">
        <stop stop-color="#2344b2"/><stop offset=".63" stop-color="#090d4a"/><stop offset="1" stop-color="#140f38"/>
      </radialGradient>
    </defs>
    <g aria-hidden="true">
      <path d="M590 420L623 442L735 583V687Q660 709 580 700L606 671Z" fill="url(#plinko-art-depth)" stroke="#d8983a" stroke-width="2"/>
      <path d="M613 540L708 567L735 602V685Q667 710 579 700L611 675Z" fill="url(#plinko-art-rail)" stroke="#ffd98a" stroke-width="1.6"/>
      <path d="M25 688Q81 712 350 712Q659 712 734 690" fill="none" stroke="#1dcfff" stroke-width="6" filter="url(#plinko-art-glow)"/>
      <path class="arcade-neon" d="M25 688Q81 712 350 712Q659 712 734 690" fill="none" stroke="#a8faff" stroke-width="2.3"/>
      <use href="#plinko-art-fan" transform="translate(0 8)" fill="url(#plinko-art-depth)" stroke="#351b2a" stroke-width="5"/>
      <use href="#plinko-art-fan" fill="url(#plinko-art-heading-rim)" stroke="#fff2bf" stroke-width="2.3"/>
      <use href="#plinko-art-fan" transform="translate(14 9) scale(.96 .91)" fill="url(#plinko-art-neon-fan)" stroke="#fbc54b" stroke-width="2"/>
      <g clip-path="url(#plinko-art-fan-mask)" opacity=".88">
        <path d="M116 155L4 49L199 128ZM126 137L59 16L216 116ZM160 115L115 0L235 108Z
                 M584 155L696 49L501 128ZM574 137L641 16L484 116ZM540 115L585 0L465 108Z" fill="#284bcb"/>
        <path d="M100 143L8 75L197 140ZM155 138L50 35L217 131ZM600 143L692 75L503 140ZM545 138L650 35L483 131Z" fill="#8a22c6"/>
        <path d="M119 151L20 119L183 149ZM580 151L679 119L517 149Z" fill="#08cffa"/>
        <path class="arcade-neon" style="--neon-delay:-7s" d="M131 141L70 28M177 125L109 6M569 141L630 28M523 125L591 6" fill="none" stroke="#ffd764" stroke-width="6" filter="url(#plinko-art-glow)"/>
        <g class="plinko-fan-lights"></g>
      </g>
      <path d="M51 51Q145 9 350 9Q557 9 647 51" fill="none" stroke="url(#plinko-art-metal-reflection)" stroke-width="4"/>
      <text class="plinko-marquee-title plinko-quick-title" fill="url(#plinko-art-letters)" stroke="#86330a" stroke-width="7" transform="translate(0 4)"><textPath href="#plinko-art-quick-title" startOffset="50%" text-anchor="middle">PLINKO</textPath></text>
      <text class="plinko-marquee-title plinko-quick-title" fill="url(#plinko-art-letters)" stroke="#fff0a3" stroke-width="2.4" filter="url(#plinko-art-letter-bloom)"><textPath href="#plinko-art-quick-title" startOffset="50%" text-anchor="middle">PLINKO</textPath></text>
      <text class="plinko-marquee-title plinko-quick-title" fill="url(#plinko-art-letter-bulbs)" opacity=".8"><textPath href="#plinko-art-quick-title" startOffset="50%" text-anchor="middle">PLINKO</textPath></text>
      <path d="M275 203H425L386 303H314Z" fill="url(#plinko-art-beam)" opacity=".53"/>
      <g class="plinko-launcher">
        <rect x="155" y="155" width="410" height="57" rx="25" fill="#211005" opacity=".82"/>
        <rect x="155" y="148" width="410" height="57" rx="25" fill="url(#plinko-art-gold-edge)" stroke="#fff0bc" stroke-width="2.4"/>
        <rect x="165" y="154" width="392" height="46" rx="21" fill="#071631" stroke="#9f550a" stroke-width="2.4"/>
        <rect x="167" y="157" width="388" height="42" rx="19" fill="url(#plinko-art-launcher-glass)" stroke="#79d6ff" stroke-width="1.9"/>
        <path d="M177 160H545M177 197H545" stroke="#90edff" fill="none" stroke-width="1.8" opacity=".81"/>
        <path d="M184 180H541" stroke="#81c4ff" fill="none" stroke-width="2.6" opacity=".19"/>
        <path d="M165 156Q154 174 164 196L179 201Q171 177 183 151Z
                 M548 151Q558 174 546 200L558 198Q571 178 560 157Z"
              fill="url(#plinko-art-heading-rim)" stroke="#fff0ad" stroke-width="1.5"/>
        <path d="M281 148Q267 176 278 201L293 204Q283 178 299 147Z
                 M397 147Q408 175 393 203L409 203Q421 178 413 150Z"
              fill="url(#plinko-art-gold-face)" stroke="#ffe49c" stroke-width="2"/>
        <path d="M281 155L276 167M276 174L275 183M277 190L281 197
                 M410 154L414 164M415 174L414 185M412 191L409 198"
              stroke="#c0faff" stroke-width="2.5" stroke-linecap="round"/>
        <circle cx="351" cy="179" r="53" fill="#2d1307"/>
        <circle cx="350" cy="177" r="51" fill="url(#plinko-art-gold-edge)" stroke="#ffe8a0" stroke-width="2.4"/>
        <circle cx="350" cy="177" r="45" fill="url(#plinko-art-launcher-well)" stroke="#67d9ff" stroke-width="3"/>
        <g class="plinko-launcher-balls" clip-path="url(#plinko-art-magazine-window)"></g>
        <path d="M181 165H271M425 165H542M182 196H269M425 197H542
                 M310 170A42 42 0 0 1 383 150M314 203A43 43 0 0 0 383 205"
              fill="none" stroke="#b4efff" stroke-width="2.3" stroke-linecap="round" opacity=".83"/>
        <path class="plinko-launcher-gate" d="M402 151H413V195L408 202L402 195Z"
              fill="url(#plinko-art-gold-face)" stroke="#ffe4a9" stroke-width="1.5"/>
        <path class="plinko-launcher-latch plinko-launcher-latch--left" d="M325 199Q334 207 350 208V215Q333 214 322 206Z"
              fill="url(#plinko-art-gold-face)" stroke="#ffe9a4" stroke-width="1.1"/>
        <path class="plinko-launcher-latch plinko-launcher-latch--right" d="M375 199Q366 207 350 208V215Q367 214 378 206Z"
              fill="url(#plinko-art-gold-face)" stroke="#ffe9a4" stroke-width="1.1"/>
        <path d="M316 216Q350 228 384 216L376 242Q371 249 350 249Q328 249 324 242Z"
              fill="url(#plinko-art-heading-rim)" stroke="#ffcf77" stroke-width="2"/>
        <path d="M341 225L350 233L359 225M341 232L350 240L359 232" fill="none"
              stroke="#b8f8ff" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>
        <path class="plinko-launcher-led" d="M185 202H223M475 202H523M332 218H368"
              fill="none" stroke="#44d9ff" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M318 112H382L398 125L390 143H310L302 125Z" fill="url(#plinko-art-gold-edge)" stroke="#fff0ae" stroke-width="2"/>
        <path d="M320 116H380L392 126L385 139H315L308 126Z" fill="#091936" stroke="#40bcff" stroke-width="1.25"/>
        <text class="plinko-launcher-count" x="350" y="134" text-anchor="middle"></text>
      </g>
    </g>`;

  function node(tag, attributes = {}) {
    const element = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  }

  function drawLamps(svg, ref, quick) {
    for (const side of [1, -1]) {
      for (let index = 0; index < 12; index++) {
        const fraction = index / 11;
        const x = CENTER + side * (218 + 67 * fraction);
        addLamp('.plinko-frame-lights', x, 144 + 508 * fraction, (quick ? 8.4 : 6.4) + fraction * 1.65, side < 0 ? index : 32 - index);
      }
    }
    for (let index = 0; index < 25; index++) {
      const fraction = index / 24;
      const curve = (fraction * 2 - 1) ** 2;
      addLamp('.plinko-marquee-lights', 52 + fraction * 596, 27 + curve * 34, 5.8, index);
      addLamp('.plinko-marquee-lights', 60 + fraction * 580, 104 + curve * 14, 5.3, 24 - index);
    }
    for (let index = 0; index < 9; index++) {
      addLamp('.plinko-base-lights', 43 + index * 77, 687 + 11 * Math.sin(index * Math.PI / 8), 5.3, 12 + index);
    }
    if (quick) {
      for (const side of [-1, 1]) {
        for (let index = 0; index < 5; index++) {
          addLamp('.plinko-fan-lights', CENTER + side * (287 - index * 16), 132 - index * 20, 6.4, index);
        }
      }
    }

    function addLamp(layer, x, y, radius, index) {
      const marquee = layer !== '.plinko-frame-lights' && layer !== '.plinko-base-lights';
      const ring = node('circle', {cx:x, cy:y, r:radius + 1.75, fill:'#743300', stroke:'#ffd980', 'stroke-width':'.65'});
      const halo = node('circle', {cx:x, cy:y, r:radius * (marquee ? 3.0 : 2.45), fill:ref(marquee ? 'marquee-halo' : 'lamp-halo')});
      const lamp = node('circle', {cx:x, cy:y, r:radius, fill:ref('bulb')});
      const lights = node('g', {
        class:'arcade-lamp', style:`--lamp-phase:${(index % 8) / 8}`});
      lights.append(halo, lamp);
      svg.querySelector(layer).append(ring, lights);
    }
  }

  // Compartments fan outward at the bottom to continue the cabinet's perspective.
  function binEdge(fraction, y) {
    const halfWidth = 263 + (y - BIN_TOP) * .19;
    return CENTER + halfWidth * (fraction * 2 - 1);
  }

  function makeCompartment(digit, index, quantity, ref) {
    const color = COLORS[Number(digit)];
    const element = node('g', {class:'plinko-result-slot', 'data-plinko-digit':digit, role:'listitem',
      style:`--compartment-color: ${color}`});
    const face = node('path', {fill:'currentColor', opacity:'.86'});
    const shade = node('path', {fill:ref('slot-shade')});
    const sheen = node('path', {fill:ref('slot-sheen'), opacity:'.48'});
    const flash = node('path', {fill:ref('bin-halo'), class:'plinko-slot-flash'});
    const mouth = node('ellipse', {cy:BIN_TOP + 1, ry:7, fill:'#060d28', 'fill-opacity':'.77',
      stroke:'currentColor', 'stroke-width':'2.25'});
    const lip = node('path', {fill:'none', stroke:'#fff', 'stroke-opacity':'.54', 'stroke-width':'1.2'});
    const dividers = node('path', {fill:'none', stroke:'currentColor', 'stroke-width':'4.4', opacity:'.91'});
    const edge = node('path', {fill:'none', stroke:'#e5f5ff', 'stroke-width':'1.45', opacity:'.85', class:'plinko-slot-edge'});
    const floor = node('ellipse', {cy:BIN_BOTTOM - 7, ry:5, fill:'currentColor', filter:ref('glow'), class:'plinko-slot-floor'});
    const numeral = node('text', {class:'plinko-slot-digit', y:652, 'text-anchor':'middle'});
    numeral.textContent = digit;
    element.append(face, shade, sheen, flash, mouth, lip, dividers, edge, floor, numeral);

    function resize(left, right) {
      const leftTop = binEdge(left, BIN_TOP);
      const rightTop = binEdge(right, BIN_TOP);
      const leftBottom = binEdge(left, BIN_BOTTOM);
      const rightBottom = binEdge(right, BIN_BOTTOM);
      const center = (left + right) / 2;
      const mouthCenter = binEdge(center, BIN_TOP);
      const mouthRadius = (rightTop - leftTop) / 2;
      const outline = `M ${leftTop} ${BIN_TOP} H ${rightTop} L ${rightBottom} ${BIN_BOTTOM - 5} Q ${(leftBottom + rightBottom) / 2} ${BIN_BOTTOM + 8} ${leftBottom} ${BIN_BOTTOM - 5}Z`;
      for (const path of [face, shade, flash, edge]) path.setAttribute('d', outline);
      sheen.setAttribute('d', `M ${leftTop + 3} ${BIN_TOP + 6} L ${rightTop - 3} ${BIN_TOP + 6} L ${leftBottom + 9} ${BIN_BOTTOM - 12}Z`);
      mouth.setAttribute('cx', mouthCenter);
      mouth.setAttribute('rx', Math.max(0, mouthRadius - 1.4));
      lip.setAttribute('d', `M ${leftTop + 4} ${BIN_TOP + 3} Q ${mouthCenter} ${BIN_TOP + 11} ${rightTop - 4} ${BIN_TOP + 3}`);
      dividers.setAttribute('d', `M ${leftTop + 2} ${BIN_TOP + 5} L ${leftBottom + 2} ${BIN_BOTTOM - 9}M ${rightTop - 2} ${BIN_TOP + 5} L ${rightBottom - 2} ${BIN_BOTTOM - 9}`);
      floor.setAttribute('cx', binEdge(center, BIN_BOTTOM - 7));
      floor.setAttribute('rx', mouthRadius * .7);
      numeral.setAttribute('x', binEdge(center, 652));
    }

    const left = index / quantity, right = (index + 1) / quantity;
    resize(left, right);
    const center = (left + right) / 2;
    return {element, resize, x:binEdge(center, BIN_LANDING), entryX:binEdge(center, BIN_TOP),
      mouthWidth:binEdge(right, BIN_TOP) - binEdge(left, BIN_TOP)};
  }

  function quickDropPath(startY, pegRows, entryX, mouthWidth, previousPegs = new Set()) {
    const radius = BALL_RADIUS + PEG_RADIUS;
    const gravity = 1520;
    const pegs = pegRows.flat();
    // These preferences vary the presentation. The destination is supplied by the server.
    const phase = Math.random() * 2 * Math.PI;
    const sway = 56 + Math.random() * 50;
    const preferredTime = .322 + Math.random() * .047;
    const start = {x:CENTER, y:startY, vx:0, vy:0, score:0};

    function arc(from, target, seconds, fall = gravity * seconds ** 2 / 2) {
      const dx = target.x - from.x;
      const dy = target.y - from.y;
      return {...target, from, duration:seconds * 1000, dx, dy, fall,
        vx:dx / seconds, vy:(dy + fall) / seconds, launchY:(dy - fall) / seconds};
    }

    function clear(segment) {
      const {from, fall} = segment;
      const nearby = pegs.filter(peg => peg.x >= Math.min(from.x, segment.x) - radius &&
        peg.x <= Math.max(from.x, segment.x) + radius && peg.y >= from.y - radius - fall / 4 &&
        peg.y <= segment.y + radius);
      for (let sample = 1; sample < 48; sample++) {
        const {x, y} = quickBallPosition(segment, sample / 48);
        if (nearby.some(peg => (peg.x - x) ** 2 + (peg.y - y) ** 2 < (radius - .04) ** 2)) return false;
      }
      return true;
    }

    // Trace to the supplied compartment using only arcs that clear the visible pegs.
    // Keep the best route into each contact based on the preceding rebound velocity.
    let previous = [start], penultimate;
    for (const [rowIndex, row] of pegRows.entries()) {
      const progress = (rowIndex + 1) / (pegRows.length + 1);
      const drift = sway * Math.sin(Math.PI * progress) * Math.sin(phase + progress * Math.PI);
      const ideal = CENTER + (entryX - CENTER) * progress ** 1.12 + drift;
      const contactVariation = (Math.random() - .5) * .09;
      const timingVariation = (Math.random() - .5) * .016;
      const contactNormals = [-.72, -.52, -.32, .32, .52, .72].map(normal => normal + contactVariation);
      const reboundTimes = [.275, .31, .345, .38].map(time => time + timingVariation);
      const next = [];
      for (const peg of row) {
        const repeatCost = previousPegs.has(peg.element) ? 40 : 0;
        for (const nx of contactNormals) {
          const ny = -Math.sqrt(1 - nx * nx);
          const contact = {x:peg.x + radius * nx, y:peg.y + radius * ny, nx, ny, peg:peg.element, rowIndex};
          let best = null;
          for (const from of previous) {
            const initial = !from.peg;
            if (Math.abs(contact.x - from.x) > (initial ? 42 : 88)) continue;
            const impact = initial ? 0 : from.vx * from.nx + from.vy * from.ny;
            const lateral = initial ? 0 : from.vx * .83 - 1.36 * impact * from.nx;
            const upward = initial ? 0 : from.vy * .75 - 1.36 * impact * from.ny;
            const times = initial ? [Math.sqrt(2 * (contact.y - from.y) / gravity)] : reboundTimes;
            for (const seconds of times) {
              const segment = arc(from, contact, seconds);
              if (segment.vx * nx + segment.vy * ny >= 0) continue;
              if (!initial && segment.vx * from.nx + segment.launchY * from.ny <= 0) continue;
              segment.score = from.score + ((segment.vx - lateral) ** 2 + (segment.launchY - upward) ** 2) / 1400 +
                ((contact.x - ideal) / 24) ** 2 + repeatCost + (initial ? 0 : ((seconds - preferredTime) / .04) ** 2);
              if ((!best || segment.score < best.score) && clear(segment)) best = segment;
            }
          }
          if (best) next.push(best);
        }
      }
      penultimate = previous;
      previous = next;
    }

    let entry = null;
    const entryY = BIN_TOP + 8;
    const widthScale = 1 + (entryY - BIN_TOP) * .19 / 263;
    const entryCenter = CENTER + (entryX - CENTER) * widthScale;
    const room = mouthWidth * widthScale / 2 - BALL_RADIUS - .7;
    const clearance = Math.min(44, room - 1);
    const floor = BIN_BOTTOM - BALL_RADIUS - 7;
    const travel = floor - entryY;
    const floorScale = 1 + (floor - BIN_TOP) * .19 / 263;
    const floorCenter = CENTER + (entryX - CENTER) * floorScale;
    const floorRoom = mouthWidth * floorScale / 2 - BALL_RADIUS - 1.7;
    for (const from of [...previous, ...penultimate]) {
      const lastRow = from.rowIndex === pegRows.length - 1;
      const times = lastRow ? [.19, .235, .28, .325, .37, .42, .47, .52, .57] : [.37, .42, .47, .52];
      const impact = from.vx * from.nx + from.vy * from.ny;
      const lateral = from.vx * .83 - 1.36 * impact * from.nx;
      const upward = from.vy * .75 - 1.36 * impact * from.ny;
      for (const offset of [0, -.25, .25, -.5, .5, -.75, .75, -1, 1]) {
        const x = entryCenter + clearance * offset;
        if (Math.abs(x - from.x) > 110) continue;
        for (const seconds of times) {
          const segment = arc(from, {x, y:entryY}, seconds);
          if (segment.vx * from.nx + segment.launchY * from.ny <= 0) continue;
          const fallSeconds = 2 * travel / (Math.sqrt(segment.vy ** 2 + 2 * gravity * travel) + segment.vy);
          const landingX = x + segment.vx * fallSeconds;
          if (Math.abs(landingX - floorCenter) > floorRoom) continue;
          const score = from.score + ((segment.vx - lateral) ** 2 + (segment.launchY - upward) ** 2) / 1400 +
            (segment.vx / 155) ** 2 + offset ** 2 + (lastRow ? 0 : 20);
          if ((!entry || score < entry.score) && clear(segment)) entry = {...segment, score, landingX, fallSeconds};
        }
      }
    }
    if (!entry) return null;

    const {landingX, fallSeconds} = entry;
    const path = [];
    for (let segment = entry; segment.from; segment = segment.from) path.unshift(segment);
    path.push({from:entry, x:landingX, y:floor, duration:fallSeconds * 1000,
      dx:landingX - entry.x, dy:travel, fall:gravity * fallSeconds ** 2 / 2});
    for (const [height, duration] of [[6, 168], [1.6, 91]]) {
      path.push({from:path.at(-1), x:landingX, y:floor, duration, dx:0, dy:0, fall:height * 4});
    }
    return path;
  }

  function quickBallPosition(segment, t) {
    const {from, dx, dy, fall} = segment;
    return {x:from.x + dx * t, y:from.y + (dy - fall) * t + fall * t * t};
  }

  function ballPosition(from, to, t) {
    if (!from.peg) {
      const rebound = to.settling ? 23 * t * (1 - t) : 0;
      return {x:from.x + (to.x - from.x) * t, y:from.y + (to.y - from.y) * t * t - rebound};
    }

    // Rebound toward the peg's outside edge before falling past it. Only
    // cross toward the next target once the whole ball clears this peg.
    if (t < .24) {
      const p = t / .24;
      const slide = p * p * (3 - 2 * p);
      return {x:from.x + (from.escapeX - from.x) * slide, y:from.y - 22 * p * (1 - p)};
    }
    const clearY = from.pegY + BALL_RADIUS + PEG_RADIUS + 1;
    if (t < .63) {
      const p = (t - .24) / .39;
      return {x:from.escapeX, y:from.y + (clearY - from.y) * p};
    }
    const p = (t - .63) / .37;
    const slide = p * p * (3 - 2 * p);
    const fall = to.peg ? p ** 2.2 : p;
    return {x:from.escapeX + (to.x - from.escapeX) * slide, y:clearY + (to.y - clearY) * fall};
  }

  function createQuickLauncher(svg, ref, reducedMotion) {
    const launcher = svg.querySelector('.plinko-launcher');
    const track = launcher.querySelector('.plinko-launcher-balls');
    const count = launcher.querySelector('.plinko-launcher-count');
    // The upper-right seat feeds down into the standby seat beside the outlet.
    const seats = [[CENTER, QUICK_START_Y], [378, 188], [377, 159]];
    const balls = Array.from({length:MAGAZINE_CAPACITY}, () => {
      const element = node('g', {class:'plinko-launcher-ball', visibility:'hidden'});
      element.append(node('circle', {r:BALL_RADIUS, fill:ref('ball'), stroke:'#ffe184', 'stroke-width':'1'}));
      track.append(element);
      return {element, angle:0};
    });
    let loadedRound = null;
    let ready;

    function place(ball, x, y, animate, delay = 0) {
      if (ball.x === x && ball.y === y) return ball.motion?.finished;
      const from = ball.element.style.transform;
      if (animate) ball.angle += (x - ball.x) * 180 / (Math.PI * BALL_RADIUS);
      ball.motion?.cancel();
      ball.motion = null;
      ball.x = x;
      ball.y = y;
      const to = `translate(${x}px,${y}px) rotate(${ball.angle}deg)`;
      ball.element.style.transform = to;
      if (animate && from) {
        ball.motion = ball.element.animate([{transform:from}, {transform:to}], {
          duration:250, delay, fill:'backwards', easing:'cubic-bezier(.24,.65,.33,1)'
        });
        return ball.motion.finished;
      }
    }

    function load(round) {
      if (round === loadedRound) return ready;
      const animate = loadedRound !== null && round === loadedRound + 1 && !reducedMotion.matches;
      loadedRound = round;
      const remaining = MAGAZINE_CAPACITY - round;
      const chamber = window.EventDeskDigitDraw.arcadeTurnEnd(round) - round;
      const feeding = animate && chamber > 0 && window.EventDeskDigitDraw.arcadeTurnEnd(round - 1) === round;
      launcher.classList.toggle('is-feeding', feeding);
      count.textContent = `${remaining}/${MAGAZINE_CAPACITY}`;
      const motions = balls.map((ball, index) => {
        const offset = index - round;
        ball.element.setAttribute('visibility', offset < 0 ? 'hidden' : 'visible');
        if (offset < 0) return;
        if (offset < chamber) return place(ball, ...seats[offset], animate, feeding ? 90 + 50 * offset : 0);
        return place(ball, 426 + (offset - chamber) * 28, 179, animate, feeding ? 140 : 0);
      });
      const loading = Promise.allSettled(motions);
      ready = loading;
      loading.then(() => {
        if (ready === loading) launcher.classList.remove('is-feeding');
      });
      return ready;
    }

    function release(round) {
      balls[round].element.setAttribute('visibility', 'hidden');
      count.textContent = `${MAGAZINE_CAPACITY - round - 1}/${MAGAZINE_CAPACITY}`;
      const turnEnd = window.EventDeskDigitDraw.arcadeTurnEnd(round);
      for (let next = round + 1; next < turnEnd; next++) {
        const seat = next - round - 1;
        place(balls[next], ...seats[seat], !reducedMotion.matches, 150 + 50 * seat)?.catch(() => {});
      }
    }

    return {load, release};
  }

  function create(root, {quick = false} = {}) {
    const prefix = `plinko-art-${++cabinetCount}-`;
    const ref = name => `url(#${prefix}${name})`;
    root.classList.add('plinko-cabinet');
    root.classList.toggle('plinko-cabinet--quick', quick);
    root.innerHTML = artwork.replace('<!-- Quick Plinko marquee -->', quick ? quickMarquee : '').replaceAll('plinko-art-', prefix);

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const svg = root.querySelector('svg');
    const pegs = svg.querySelector('.plinko-pegs');
    const slots = svg.querySelector('.plinko-slots');
    const ball = svg.querySelector('.plinko-ball');
    const trail = svg.querySelector('.plinko-ball-trail');
    drawLamps(svg, ref, quick);
    const startY = quick ? QUICK_START_Y : START_Y;
    const launcher = quick ? createQuickLauncher(svg, ref, reducedMotion) : null;

    const pegRows = (quick ? [269, 318, 367, 416, 465, 514, 563] : PEG_Y).map((y, rowIndex) => {
      const count = rowIndex % 2 === 0 ? 9 : 10;
      const spread = 189 + (y - PEG_Y[0]) * .155;
      return Array.from({length: count}, (_, index) => {
        const x = CENTER + spread * ((index + (rowIndex % 2 ? 0 : .5)) / 4.5 - 1);
        const shadow = node('circle', {cx:x + 1.9, cy:y + 3.7, r:PEG_RADIUS + 1.3, fill:'#0a092a', opacity:'.74'});
        const element = node('circle', {cx:x, cy:y, r:PEG_RADIUS, fill:ref('peg'), stroke:'#ffc461',
          'stroke-width':'.7', class:'plinko-peg'});
        pegs.append(shadow, element);
        return {x, y, element};
      });
    });

    let slotElements = new Map();
    let frame = 0;
    let settle = null;
    let highlightedPeg = null;
    const previousPegs = new Set();
    let finishMorph, morphReady;

    function moveBall(x, y, rotation = 0) {
      ball.setAttribute('cx', x);
      ball.setAttribute('cy', y);
      if (quick) ball.setAttribute('transform', `rotate(${rotation} ${x} ${y})`);
    }

    function parkBall() {
      moveBall(CENTER, startY);
      ball.setAttribute('visibility', 'visible');
    }

    function reset() {
      finishMorph?.();
      cancelAnimationFrame(frame);
      if (settle) settle(null);
      frame = 0;
      settle = null;
      highlightedPeg?.classList.remove('is-hit');
      highlightedPeg = null;
      slotElements.forEach(({element}) => element.classList.remove('is-landed'));
      ball.setAttribute('visibility', 'hidden');
      trail.classList.remove('is-moving');
      trail.removeAttribute('points');
    }

    function render(options, {round = 0} = {}) {
      const launcherReady = launcher?.load(round);
      const digitOrder = options.map(({digit}) => String(digit));
      const sameDigits = digitOrder.join('') === [...slotElements.keys()].join('');
      if (sameDigits && finishMorph) return Promise.all([launcherReady, morphReady]);
      reset();
      if (digitOrder.length && !quick) parkBall();
      if (sameDigits) return launcherReady;
      if (quick) return Promise.all([launcherReady, renderQuickCompartments(digitOrder)]);

      const before = new Map([...slotElements].map(([digit, {element}]) => [digit, element.getBBox()]));
      slotElements = new Map(digitOrder.map((digit, index) =>
        [digit, makeCompartment(digit, index, digitOrder.length, ref)]));
      slots.replaceChildren(...[...slotElements.values()].map(({element}) => element));
      if (reducedMotion.matches) return;

      slotElements.forEach(({element}, digit) => {
        const old = before.get(digit);
        const next = element.getBBox();
        if (!next.width || typeof element.animate !== 'function') return;
        const first = old?.width
          ? {transform:`translateX(${old.x - next.x}px) scaleX(${old.width / next.width})`}
          : {opacity: 0, transform:'translateY(6px)'};
        element.animate([first, {opacity:1, transform:'none'}], {duration:280, easing:'ease-out'});
      });
    }

    function renderQuickCompartments(digits) {
      const before = slotElements;
      const after = new Map(digits.map((digit, index) =>
        [digit, makeCompartment(digit, index, digits.length, ref)]));
      slotElements = after;
      const finalElements = [...after.values()].map(({element}) => element);
      if (reducedMotion.matches || !before.size || !after.size) {
        slots.replaceChildren(...finalElements);
        return;
      }

      // The physical order, including after a shuffle, drives both the painted bays and the landing.
      const previous = [...before.keys()];
      const changes = [...new Set([...previous, ...digits])].map(digit => {
        const from = previous.indexOf(digit), to = digits.indexOf(digit);
        const wasPresent = from >= 0, isPresent = to >= 0;
        const left = wasPresent ? from / before.size : (to + .5) / after.size;
        const right = wasPresent ? (from + 1) / before.size : left;
        const nextLeft = isPresent ? to / after.size : (from + .5) / before.size;
        const nextRight = isPresent ? (to + 1) / after.size : nextLeft;
        const slot = after.get(digit) ?? before.get(digit);
        if (!isPresent) slot.element.setAttribute('aria-hidden', 'true');
        return {slot, left, right, nextLeft, nextRight, wasPresent, isPresent};
      });
      slots.replaceChildren(...changes.map(({slot}) => slot.element));

      function resize(progress) {
        for (const {slot, left, right, nextLeft, nextRight, wasPresent, isPresent} of changes) {
          slot.resize(left + (nextLeft - left) * progress, right + (nextRight - right) * progress);
          slot.element.setAttribute('opacity', wasPresent ? (isPresent ? 1 : 1 - progress) : progress);
        }
      }

      const started = performance.now();
      const duration = 470;
      let morphFrame;
      resize(0);
      morphReady = new Promise(resolve => {
        finishMorph = () => {
          cancelAnimationFrame(morphFrame);
          resize(1);
          slots.replaceChildren(...finalElements);
          finishMorph = null;
          resolve();
        };
        function step(stamp) {
          const t = Math.min(1, (stamp - started) / duration);
          if (t === 1) finishMorph();
          else {
            resize(t * t * (3 - 2 * t));
            morphFrame = requestAnimationFrame(step);
          }
        }
        morphFrame = requestAnimationFrame(step);
      });
      return morphReady;
    }

    function play(digit, {forced = false, onPegHit, round = 0} = {}) {
      const selected = slotElements.get(String(digit));
      if (!selected) return Promise.resolve(null);
      reset();
      launcher?.release(round);
      const {element, x, entryX, mouthWidth} = selected;
      if ((forced && !quick) || reducedMotion.matches) {
        parkBall();
        moveBall(x, BIN_LANDING);
        element.classList.add('is-landed');
        return Promise.resolve(element);
      }
      parkBall();

      const path = [{x:CENTER, y:startY, duration:0}];
      const gravityPath = quick ? quickDropPath(startY, pegRows, entryX, mouthWidth, previousPegs) : null;
      if (gravityPath) {
        path.push(...gravityPath);
        previousPegs.clear();
        for (const segment of gravityPath) if (segment.peg) previousPegs.add(segment.peg);
      } else {
        for (const [index, row] of pegRows.entries()) {
          const from = path.at(-1);
          const progress = (index + 1) / pegRows.length;
          const drift = (index % 2 ? 25 : -25) * (1 - progress);
          const target = CENTER + (entryX - CENTER) * progress + drift;
          const peg = row.reduce((best, candidate) =>
            Math.abs(candidate.x - target) < Math.abs(best.x - target) ? candidate : best);
          const direction = peg.x >= (from.escapeX ?? from.x) ? -1 : 1;
          const contact = BALL_RADIUS + PEG_RADIUS;
          const touchX = contact * direction * .51;
          const touchY = Math.sqrt(contact ** 2 - touchX ** 2);
          const duration = quick ? (index === 0 ? 138 : 110) : (index === 0 ? 268 : 193 - 3 * index);
          path.push({x:peg.x + touchX, y:peg.y - touchY, duration,
            peg:peg.element, pegY:peg.y, escapeX:peg.x + direction * (contact + .9)});
        }
        path.push({x:entryX, y:BIN_TOP + 1, duration:quick ? 100 : 178});
        path.push({x, y:BIN_LANDING, duration:quick ? 90 : 160});
        path.push({x, y:BIN_LANDING, duration:quick ? 65 : 200, settling:true});
      }

      const started = performance.now();
      const trailPoints = [];
      let segment = 1;
      let elapsed = 0;
      let lastX = CENTER, rotation = 0;
      trail.classList.add('is-moving');
      return new Promise(resolve => {
        settle = resolve;
        function step(stamp) {
          const position = (stamp - started) * (quick && !gravityPath ? .38 : 1);
          while (segment < path.length && position >= elapsed + path[segment].duration) {
            elapsed += path[segment].duration;
            highlightedPeg?.classList.remove('is-hit');
            highlightedPeg = path[segment].peg;
            highlightedPeg?.classList.add('is-hit');
            if (highlightedPeg && !document.hidden) onPegHit?.(path[segment].rowIndex ?? segment - 1);
            segment++;
          }
          if (segment === path.length) {
            const landed = path.at(-1);
            moveBall(landed.x, landed.y, rotation);
            trail.classList.remove('is-moving');
            element.classList.add('is-landed');
            settle = null;
            frame = 0;
            resolve(element);
            return;
          }
          const from = path[segment - 1];
          const to = path[segment];
          const t = Math.max(0, (position - elapsed) / to.duration);
          const point = gravityPath ? quickBallPosition(to, t) : ballPosition(from, to, t);
          rotation += (point.x - lastX) * 18 / BALL_RADIUS;
          lastX = point.x;
          moveBall(point.x, point.y, rotation);
          trailPoints.push({position, x:point.x.toFixed(1), y:point.y.toFixed(1)});
          while (trailPoints[0].position < position - 76) trailPoints.shift();
          trail.setAttribute('points', trailPoints.map(sample => `${sample.x},${sample.y}`).join(' '));
          frame = requestAnimationFrame(step);
        }
        frame = requestAnimationFrame(step);
      });
    }

    return {render, play, reset};
  }

  return {create};
})();
