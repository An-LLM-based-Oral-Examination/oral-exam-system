// A lightweight isometric stack of exam papers, checklist and progress chart.
export function DepartmentOverviewScene() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 380 200"
      className="absolute inset-0 m-auto h-full max-h-56 w-full"
    >
      <defs>
        <linearGradient id="dh-sheet" x2=".7" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#94dfff" />
        </linearGradient>
        <linearGradient id="dh-edge" x2=".5" y2="1">
          <stop stopColor="#64dbfc" />
          <stop offset="1" stopColor="#4266d0" />
        </linearGradient>
        <linearGradient id="dh-glass" x2=".8" y2="1">
          <stop stopColor="#306ec1" />
          <stop offset="1" stopColor="#102c68" />
        </linearGradient>
        <path
          id="dh-page"
          d="M83 63 Q78 55 92 53 L217 31 Q228 29 235 37 L295 110 Q302 119 287 122 L157 149 Q146 151 139 142Z"
        />
      </defs>
      <ellipse
        cx="188"
        cy="115"
        rx="165"
        ry="62"
        stroke="#74dfff"
        strokeOpacity=".35"
        fill="none"
        transform="rotate(-10 188 115)"
      />
      <ellipse cx="192" cy="150" rx="111" ry="25" fill="#051e51" opacity=".28" />
      {[25, 17, 9, 1].map((d) => (
        <g key={d} transform={'translate(0 ' + d + ')'}>
          <use href="#dh-page" y="5" fill="#3155aa" />
          <use
            href="#dh-page"
            fill={d === 1 ? 'url(#dh-sheet)' : 'url(#dh-edge)'}
            stroke="#9ce7ff"
          />
        </g>
      ))}
      <g transform="matrix(1 -.19 .7 .87 109 65)">
        {[0, 26, 52].map((y) => (
          <g key={y} transform={'translate(0 ' + y + ')'}>
            <rect width="16" height="16" rx="4" fill="#098978" />
            <path
              d="M4 8l3 3 6-7"
              stroke="white"
              strokeWidth="2.4"
              strokeLinecap="round"
              fill="none"
            />
            <rect x="24" y="2" width="68" height="5" rx="2.5" fill="#3468aa" />
            <rect x="24" y="11" width="43" height="3" rx="1.5" fill="#78acdd" />
          </g>
        ))}
      </g>
      <g transform="translate(211 29) skewY(-10)">
        <rect x="4" y="5" width="102" height="86" rx="14" fill="#0c2857" />
        <rect
          width="102"
          height="86"
          rx="14"
          fill="url(#dh-glass)"
          stroke="#90edff"
          strokeWidth="2"
        />
        {[20, 34, 46, 57].map((h, i) => (
          <rect
            key={h}
            x={15 + i * 19}
            y={71 - h}
            width="13"
            height={h}
            rx="4"
            fill={['#95adff', '#64cdf9', '#56e1d0', '#93f5c1'][i]}
          />
        ))}
      </g>
      <circle cx="89" cy="137" r="22" fill="#0d726f" />
      <circle cx="89" cy="133" r="22" fill="#22b696" stroke="#87ffdb" strokeWidth="2" />
      <path
        d="M78 133l7 7 14-15"
        fill="none"
        stroke="white"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M64 44v16m-8-8h16m251 76v12m-6-6h12"
        stroke="#92ecff"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  )
}
