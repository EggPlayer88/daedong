// 홈과 디자인 미리보기에서 함께 쓰는 학교 풍경. 실제 교사·학교 사진은 사용하지 않는다.
function Tree({ x, y, k = 1, mint = false }: { x: number; y: number; k?: number; mint?: boolean }) {
  return <g transform={'translate(' + x + ' ' + y + ') scale(' + k + ')'}>
    <path d="M-2 1 0-37 2 1" fill="#456682" />
    <path d="M-2-13C-20-11-24-28-16-37-16-57 5-65 13-45 26-32 17-10-2-13Z" fill={mint ? '#51c6b6' : '#329e87'} />
    <path d="M-17-25C-18-37-16-54-3-55 3-54 8-46 5-36 2-22-9-21-17-25Z" fill={mint ? '#92e2bf' : '#61c895'}/>
    <path d="M0-7v-30m0 19-9-9m9 3 7-8" stroke="#34777e" strokeWidth="1.4" fill="none" strokeLinecap="round"/>
  </g>
}

function Wing({ x, count, y }: { x: number; count: number; y: number }) {
  const w = count * 22 + 12
  return <g transform={'translate(' + x + ' ' + y + ')'}>
    <rect width={w} height="80" fill="url(#facade)"/>
    <path d={'M0 2h' + w + 'l-9 5H0Z'} fill="#b6c8e6"/>
    <rect x="-3" y="-4" width={w+6} height="6" rx="1.6" fill="#4c87dc"/>
    {[10, 32, 54].map(dy => <g key={dy}>
      {Array.from({length:count},(_,n) => <g key={n} transform={'translate(' + (n*22+9) + ' ' + dy + ')'}>
        <rect width="16" height="14" rx="1.4" fill={(n + dy) % 3 === 0 ? 'var(--window-light, url(#glass))' : 'url(#glass)'}/>
        <path d="M8 0v14M0 4h16" stroke="#fcffff" strokeWidth="1"/>
      </g>)}
      <rect x="0" y={dy+15} width={w} height="2" fill="#c2dcf7"/>
    </g>)}
  </g>
}

export function Campus() {
  return <svg className="campus" aria-hidden="true" viewBox="0 0 706 244" fill="none">
    <defs>
      <linearGradient id="facade" x2="0" y2="1"><stop stopColor="var(--school-wall,#fff)"/><stop offset="1" stopColor="var(--school-wall-shade,#dfecff)"/></linearGradient>
      <linearGradient id="glass" x2=".45" y2="1"><stop stopColor="#3068b5"/><stop offset="1" stopColor="#8ec9ff"/></linearGradient>
      <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#71b0ff"/><stop offset="1" stopColor="#366dfe"/></linearGradient>
      <linearGradient id="ridge"><stop stopColor="var(--ridge,#91c7fb)" stopOpacity="0"/><stop offset=".45" stopColor="var(--ridge,#91c7fb)" stopOpacity=".73"/></linearGradient>
      <linearGradient id="hill"><stop stopColor="#b8e6e8" stopOpacity="0"/><stop offset=".48" stopColor="#a2dbe0"/><stop offset="1" stopColor="#8acbd2"/></linearGradient>
      <linearGradient id="lawn"><stop stopColor="#87dcc0" stopOpacity="0"/><stop offset=".45" stopColor="#86dcbc"/><stop offset="1" stopColor="#4db9a0"/></linearGradient>
      <linearGradient id="brick" x2=".9" y2="1"><stop stopColor="#ffca95"/><stop offset="1" stopColor="#f99975"/></linearGradient>
      <path id="cloud" d="M0 0c1-7 9-12 17-11 3-19 33-25 42-6 9-5 18 2 19 9 11 0 14 4 15 8Z" fill="white"/>
    </defs>
    <g transform="translate(106 24)">
    <circle cx="472" cy="42" r="48" fill="#fff" opacity=".23"/>
    <circle cx="472" cy="42" r="35" fill="var(--school-sun,#ffda75)"/>
    <g opacity="var(--cloud-light, .94)">
      <use href="#cloud" transform="translate(74 94) scale(1.06)"/>
      <use href="#cloud" transform="translate(474 64) scale(1.19)"/>
      <use href="#cloud" transform="translate(377 39) scale(.5)" opacity=".75"/>
      <use href="#cloud" transform="translate(-28 121) scale(.48)" opacity=".75"/>
    </g>
    <g className="campus-stars" opacity="var(--star-light,0)" fill="#fff">
      {[[96,46],[259,50],[422,8],[40,13],[567,23],[296,5],[350,2],[513,19],[94,102],[413,66],[68,83]].map(([x,y],n)=>
        <circle key={x} cx={x} cy={y} r={n % 3 === 0 ? 2.2 : 1.4}/>)}
    </g>
    <g className="campus-flight">
      <path d="M-53 162C9 144 14 75 51 70s27 43 3 25 41-64 97-66" stroke="var(--trail,#639cf6)" strokeDasharray="5 7" strokeWidth="2" strokeLinecap="round" opacity=".76"/>
      <g transform="translate(149 22) rotate(-12)">
        <path d="m0 4 73-10-53 27Z" fill="url(#paper)"/>
        <path d="m20 21 53-27-49 42Z" fill="#214cbb"/>
        <path d="m29 24-5 12 21-17Z" fill="#80afff"/>
        <path d="M29 24 73-6 55 36Z" fill="url(#paper)"/>
      </g>
    </g>
    <g stroke="#507eb6" strokeWidth="2.5" strokeLinecap="round" opacity=".73">
      <path d="M242 65q6-1 10 5 1-6 8-9M269 77q5 0 8 4 2-6 7-7M226 49q5 0 7 4 1-5 6-6"/>
    </g>
    <path d="M-106 198c99-16 108-67 198-58 38 4 76-46 117-47 43-2 71 37 132 15s82-23 114-19 75 11 145-24v155H-106Z" fill="url(#ridge)"/>
    <g className="campus-land">
    <path d="M0 203c135-14 166-56 253-55s88-39 159-18 85-18 188-2v92H0Z" fill="url(#hill)" />
    <path d="M0 220c72-53 212-41 319-36 94 4 144-35 281-37v73Z" fill="url(#lawn)" />
    <g opacity=".62" fill="#53b99f">
      {[118,149,177,195,484,509,540,572,598].map((x,n) =>
        <rect key={x} x={x} y={121-(n%3)*14} width={36} height={79} rx={18}/>)}
    </g>
    <Tree x={197} y={192} k={1.37} mint/><Tree x={477} y={190} k={1.48} mint/>
    <Tree x={525} y={195} k={1.17}/><Tree x={577} y={183} k={1.51} mint/>
    </g>
    <Wing x={211} y={117} count={5}/><Wing x={373} y={110} count={5}/>
    <path d="M379 109h18v81h-18zm-94 7h21v79h-21Z" fill="#5881b8" opacity=".18"/>
    <rect x="302" y="86" width="81" height="111" fill="url(#brick)"/>
    <path d="M299 96h88l-45-33Z" fill="#ffecce"/>
    <path d="m294 96 48-36 49 36" stroke="#3766b4" strokeWidth="7" strokeLinejoin="round" strokeLinecap="round"/>
    <path d="m342 60 48 35" stroke="#578ee3" strokeWidth="6" strokeLinecap="round"/>
    <path d="M342 58V23" stroke="#6483a9" strokeWidth="2.5"/>
    <path d="M343 24c12-5 19 8 33 1l-3 16c-12 7-20-7-30-1Z" fill="#3174f0"/>
    <circle cx="342" cy="96" r="15.3" fill="#fff" stroke="#43649e" strokeWidth="3.4"/>
    <path d="M342 87v9l7 4" stroke="#4466a3" strokeWidth="2.5" strokeLinecap="round"/>
    {[310,333,356].map(x=><g key={x}><rect x={x} y="120" width="18" height="20" fill="url(#glass)" stroke="#fff" strokeWidth="3"/><path d={'M'+(x+9)+' 120v20'} stroke="white" strokeWidth="1.7"/></g>)}
    <path d="M302 156h81v40h-81Z" fill="#e88c65"/>
    <rect x="312" y="156" width="60" height="36" fill="#426da9"/>
    <path d="M320 192v-28h45v28Z" fill="url(#glass)" />
    <path d="M342 164v28M320 173h45" stroke="#d9eeff" strokeWidth="2"/>
    <path d="M308 155v38m68-38v38" stroke="white" strokeWidth="8"/>
    <rect x="293" y="151" width="98" height="7" fill="#4976bd" rx="2"/>
    <rect x="295" y="191" width="94" height="6" fill="#ccdef2"/>
    <path d="M291 197h102v6H291Z" fill="white" />
    <g className="campus-land">
    <Tree x={237} y={205} k={1.06}/><Tree x={155} y={206} k={.94}/>
    <Tree x={453} y={202} k={.87} mint/><Tree x={502} y={210} k={1.53}/>
    <path d="M65 220c18-24 38-19 49-12 7-20 39-19 51 0 10-15 26-15 35-12 12-22 33-17 41-5q20-12 36 8l20 21Zm315 0q15-25 35-24 19-23 41 1 17-12 39 3 24-20 43-6 29-37 62-14v40Z" fill="#52b99e"/>
    <path d="M0 220q124-35 215-15t188 0q140-15 197 8v7Z" fill="url(#lawn)"/>
    <path d="M151 220q18-23 46-6 33-31 70 6M405 220q22-20 49-10 38-28 65 10" fill="#97e3b0"/>
    <path d="m312 203-42 17h141l-40-17Z" fill="#fff2cf"/>
    <path d="M302 207h79m-99 9h119" stroke="white" strokeWidth="2" opacity=".9"/>
    <g fill="#fff9c9">{[[188,209],[205,202],[232,208],[451,210],[471,201],[496,206],[528,204],[547,195]].map(([x,y])=><circle key={x} cx={x} cy={y} r="2.2"/>)}</g>
    </g>
    </g>
  </svg>
}
