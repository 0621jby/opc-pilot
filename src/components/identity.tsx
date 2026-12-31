import { useId } from "react";

export function Brand() {
  return <span className="pilot-wordmark">
    <svg width="32" height="32" viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path d="M3 13.9 32 3.1a1 1 0 0 1 1.3 1.3L22.2 33a1.1 1.1 0 0 1-2 .1l-5.3-11.4L3 16a1.1 1.1 0 0 1 0-2.1Z" fill="#f15b2a"/>
      <path d="m14.9 21.7 12-12-16 10 4 2Z" fill="#fff8ee"/>
      <path d="M4.2 23.8 11 25l1.1 6.8L4 32Z" fill="#202d3e"/>
    </svg>
    <span>OPC Pilot</span>
  </span>;
}

// Vector seascape shared by the sign-in screen and the empty workspace.
export function Harbor({ className }: { className?: string }) {
  const uid = useId().replace(/[^a-z0-9]/gi, "");
  const key = (name: string) => uid + name;
  const fill = (name: string) => "url(#" + key(name) + ")";
  return <svg aria-hidden="true" className={className} viewBox="0 0 760 930" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id={key("sky")} x1="0" y1="0" x2="0.15" y2="1">
        <stop stopColor="#cddde0"/><stop offset=".63" stopColor="#ffe6c5"/><stop offset="1" stopColor="#ffc692"/>
      </linearGradient>
      <linearGradient id={key("sea")} x1="0" y1="0" x2=".07" y2="1">
        <stop stopColor="#99c3c8"/><stop offset=".45" stopColor="#6398af"/><stop offset="1" stopColor="#285579"/>
      </linearGradient>
      <linearGradient id={key("sun")} x1="0" y1="0" x2=".18" y2="1">
        <stop stopColor="#ff7436"/><stop offset="1" stopColor="#ffac5e"/>
      </linearGradient>
      <filter id={key("paper")} x="0%" y="0%" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency=".77" numOctaves="3" stitchTiles="stitch" seed="5"/>
        <feColorMatrix type="saturate" values="0"/>
      </filter>
      <pattern id={key("shade")} width="5" height="5" patternUnits="userSpaceOnUse">
        <path d="M0 0V5" stroke="#17344a" strokeWidth="1.5" opacity=".36"/>
      </pattern>
      <g id={key("tree")}>
        <path d="M0 0v-40" stroke="#102a38" strokeWidth="4"/>
        <path d="M0-14C-17-18-5-93 2-116 8-81 19-14 0-14Z" fill="#172f40"/>
        <path d="M1-115C-8-79-10-29-6-21L1-44Z" fill="#325365"/>
      </g>
    </defs>
    <path fill={fill("sky")} d="M0 0h760v930H0Z"/>
    <circle cx="482" cy="334" r="139" fill={fill("sun")}/>
    <g fill="#fff3dc" opacity=".86">
      <path d="M-30 241h341l-40-5-12-6-63-5-21-13-42-3-9-9-28 1-41 10-28 16Z"/>
      <path d="M760 165H511l36-4 15-9 45-6 26-17 38 2 33 15 56 3Z"/>
      <path d="M240 268h222l-44-5-16-5-53 1-18 5Z"/>
      <path d="M557 298h235v-18l-80-2-50 8-32-1-8 7Z"/>
    </g>
    <g fill="none" stroke="#263d4a" strokeWidth="2.5" strokeLinecap="round">
      <path d="M286 164q13 1 22 12 4-11 22-18M346 189q9 0 15 7 4-8 15-10M272 200q8-1 12 5 3-6 11-7"/>
    </g>
    <path fill="#afbab0" d="m0 336 120 29 58-4 37 4 70 28 38 6 98 38 55 9 57-23 100-27 31-22 96-28v218H0Z"/>
    <path fill="#7095a2" d="m760 387-49 21-54 14-40 26-60 19-60 7-36 19h299ZM0 357l106 51 66 8 94 40 64 10 51 28H0Z"/>
    <path fill="#3b6883" d="m760 430-87 18-41 26-57 17-38 22h223ZM0 411l92 15 52 35 108 34 21 13H0Z"/>
    <path fill={fill("sea")} d="M0 492h760v438H0Z"/>
    <path fill="#fbe0b1" d="M0 493h760v3H0Z"/>
    <g fill="#ffe3b3">
      {Array.from({ length: 48 }, (_, i) => {
        const spread = 56 + i * 1.2;
        return <rect key={i} x={472 + Math.sin(i * 74.5) * spread - 30} y={499 + i * 5.2}
          width={18 + Math.cos(i * .82) * 16 + (48 - i) * 1.1} height={i % 3 ? 1.1 : 2.8} opacity={.92 - i / 62} />;
      })}
    </g>
    <g fill="#fff5dd" opacity=".54">{Array.from({ length: 74 }, (_, i) =>
      <rect key={i} x={(i * 83.7) % 790 - 32} y={498 + (i * 83.3) % 252} width={8 + (i * 19) % 80} height={1 + i / 78}/>)}</g>
    <g transform="translate(418 548)">
      <path d="M0 2 26-57V2Z" fill="#fffcdf"/><path d="M29-43 46 2H29Z" fill="#f79755"/>
      <path d="M-3 6h55l-8 8H6Z" fill="#234057"/><path d="M4 17h39l-5 3H9Z" fill="#265975" opacity=".58"/>
    </g>
    <path d="m760 497-78 9-53 27-39 7-38 24h208Z" fill="#224968"/>
    <path d="m760 565-86 8-76 20-63 4 63 5 162-16Z" fill="#52839a"/>
    <path d="M0 617 75 593 172 614 215 655 320 681 341 705 0 762Z" fill="#153750"/>
    <path fill="#ed6538" d="m0 314 132 29 1 342L0 735Z"/>
    <path fill="#ffe5b9" d="M132 343 203 327V660l-71 25Z"/>
    <path fill="#fff2d2" d="m0 314 72-12 131 25-71 16Z"/>
    <path fill="#142c43" d="M0 409q49-33 67-7 20 22 20 73v187L0 698Z"/>
    <path fill="#963b2b" d="m0 409 10-5q38-8 42 77v185l35-4V473q-4-121-87-64Z"/>
    <path fill="#1e4053" d="M151 468q0-53 16-58t16 49v113l-32 11Z"/>
    <g><use href={"#" + key("tree")} transform="translate(239 630) scale(1.15)"/><use href={"#" + key("tree")} transform="translate(263 641) scale(.75)"/></g>
    <path fill="#ffebc4" d="m0 639 218-54 112 25-242 67Z"/>
    <path fill="#d74d27" d="m0 639 88 38v206H0Z"/>
    <path fill="#e99158" d="m88 677 242-67v249L88 893Z"/>
    <path fill={fill("shade")} d="m88 677 242-67v249L88 893Z"/>
    <path fill="#1f4056" d="M497 721 760 613v317H0v-99Z"/>
    <path fill="#ffe3b5" d="m508 672 252-78v336H508Z"/>
    <path fill="#c34a2d" d="m508 672 252-78v19l-252 87Z"/>
    <path fill="#f57239" d="m431 652 77 20v258h-77Z"/>
    <path fill="#fff2d2" d="m431 652 256-76 73 18-252 78Z"/>
    <use href={"#" + key("tree")} transform="translate(620 610) scale(.9)"/><use href={"#" + key("tree")} transform="translate(646 605) scale(1.42)"/>
    <use href={"#" + key("tree")} transform="translate(698 595) scale(1.07)"/>
    <path d="M588 930V813q0-96 63-117t64 82v152Z" fill="#132f45"/>
    <path d="M588 930V813q0-96 63-117 26-9 41 6-52 9-52 118v110Z" fill="#e27c45"/>
    <path d="m17 930 446-223 68 12-9 211Z" fill="#a94229"/>
    {Array.from({ length: 12 }, (_, i) => {
      const x = 431 - i * 35, y = 683 + i * 23, w = 88 + i * 6;
      return <g key={i} transform={"translate(" + x + " " + y + ")"}>
        <path d={"M0 0l38 -11 " + w + " 19 -38 12Z"} fill="#ffdfa6"/>
        <path d={"M0 0l" + w + " 20v17L0 17Z"} fill="#ed6633"/>
        <path d={"M" + w + " 20l38 -12v28l-38 11Z"} fill="#883b2f"/>
      </g>;
    })}
    <rect width="100%" height="100%" filter={fill("paper")} opacity=".15" style={{ mixBlendMode: "multiply" }}/>
  </svg>;
}
