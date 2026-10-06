const VIEWBOX_WIDTH = 1058;
const VIEWBOX_HEIGHT = 682;
const ASPECT_RATIO = VIEWBOX_WIDTH / VIEWBOX_HEIGHT;

type LogoProps = {
  className?: string;
  size?: number | string;
  color?: string;
  title?: string;
}

export const Logo: React.FC<LogoProps> = ({
  className,
  size = 120,
  color = "currentColor",
  title = "PUBLIX",
  ...rest
}: LogoProps) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      viewBox={`18 24 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
      fill={color}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      style={typeof size === "number" ? undefined : { aspectRatio: `${ASPECT_RATIO}` }}
      {...rest}
    >
      {title ? <title>{title}</title> : null}

      <path
        fillRule="evenodd"
        d="M960,257 L982,257 A171.5,171.5 0 0 1 982,563 L960,563 Z
           M960,346.8 L982,346.8 A100,100 0 0 1 982,473.2 L960,473.2 Z"
      />

      <path
        d="M636,100 C600,50 520,24 430,24 C320,24 235,100 210,222
           C115,226 28,300 18,400 C18,520 100,598 200,598 L350,598
           C420,600 485,625 512,655
           C470,590 400,545 300,538 C250,535 220,536 190,535
           C120,525 82,470 82,400 C82,335 130,288 200,285
           C270,285 335,320 368,362
           C345,310 310,265 268,242
           C278,170 340,92 430,90 C500,88 565,108 600,140 Z"
      />

      <path
        fillRule="evenodd"
        d="M548,285 C560,215 650,120 760,72 C800,56 840,42 878,30
           L878,468 C760,490 670,520 620,592 C590,630 565,670 553,706
           C550,685 540,655 520,625 C460,540 330,503 238,497
           L238,350 L285,350 L285,442 C380,452 475,500 540,592 Z
           M605,535 C600,380 620,200 815,122 L815,418 C730,470 650,490 605,535 Z"
      />

      <path d="M413,185 C480,185 535,215 552,280 L548,292 C525,245 470,215 413,210 Z" />

      <path d="M642,632 C705,575 810,540 918,516 L982,516 L982,575 C860,578 740,590 642,632 Z" />

      <path d="M880,137 L982,95 L982,575 L918,575 L918,203 L880,203 Z" />
    </svg>
  );
}
