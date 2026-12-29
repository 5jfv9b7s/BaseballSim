import { pennantClubs } from '../../data/reboot/clubs.ts';

// 48角の共通グリッド。改名や並べ替えでも同じ紋章を使う。
const emblems: Record<(typeof pennantClubs)[number]['clubId'], string> = {
  'club-a':
    'M4 6 18 12 24 4 30 12 44 6 38 29 24 44 10 29ZM10 19 19 29 22 24ZM38 19 29 29 26 24ZM20 34 24 39 28 34Z',
  'club-h':
    'M21 16A7 7 0 1 1 27 16L27 21H36V26H27V37Q34 35 37 29L33 29 44 22Q45 38 24 45Q3 38 4 22L15 29H11Q14 35 21 37V26H12V21H21ZM21 10A3 3 0 1 0 27 10A3 3 0 1 0 21 10',
  kohaku:
    'M5 13Q17 8 20 20T34 27Q38 24 33 15L26 11 31 5Q42 3 43 17Q47 42 19 40Q10 39 4 30L16 32 5 24 18 27Z',
  asagiri:
    'M3 23 10 4 17 16 33 9 29 19 45 24 33 33H22L8 43 14 28ZM19 19 27 22 26 25 20 24ZM26 38H44V41H26Z',
  minato:
    'M3 31Q13 3 34 10Q45 14 43 26Q37 17 30 22Q21 35 45 33Q36 43 20 36Q10 32 3 40L9 29Q17 22 23 20Q12 20 3 31Z',
  yamato:
    'M4 8 21 15V26L12 17 17 31 24 37 31 31 36 17 27 26V15L44 8 38 32 24 45 10 32ZM24 5 30 10 24 14 18 10Z',
  hokuto:
    'M4 17Q-1 1 15 7L18 11Q24 9 30 11L34 7Q49 1 44 17L40 33 31 42H17L8 33ZM11 19 19 22 17 25 11 23ZM37 19 29 22 31 25 37 23ZM18 32 24 38 30 32 27 29 21 29Z',
  sakura:
    'M2 9 19 16 24 8 30 12 27 16 46 9 41 19 31 23 40 23 34 29 28 30 32 42 24 38 16 42 20 30 14 29 8 23 17 23 7 19Z',
  nishino:
    'M3 6 19 12 21 23 7 16 12 21 21 27 24 36 27 27 36 21 41 16 27 23 29 12 45 6 39 31 24 44 9 31ZM20 5H28L24 19Z',
  seiran:
    'M7 42Q-1 23 20 18L10 5 26 12 38 4 35 15 46 25 35 30 29 24Q16 25 21 32L38 35 21 43 9 35ZM25 17 30 21 34 18Z',
  nanpu: 'M6 30 25 5 45 11 34 14 42 21 29 19 19 31 32 26 18 41 4 44 15 28ZM25 11 27 15 31 12Z',
  takamine: 'M24 3 30 16 45 18 34 28 37 44 24 36 11 44 14 28 3 18 18 16ZM24 16 15 33 24 27 33 33Z',
};
type Club = { clubId: string; name: string; color: string };
export function Crest({ club }: { club: Club }) {
  const path = emblems[club.clubId as keyof typeof emblems];
  return (
    <svg className="crest" aria-hidden="true" viewBox="0 0 52 56">
      <path
        fill={club.color}
        stroke="#dbfaff"
        strokeWidth="2"
        d="M26 2 50 9 48 32Q46 45 26 54Q6 45 4 32L2 9Z"
      />
      <path d="M5 12 46 29 43 36 8 21Z" fill="#011932" opacity=".22" />
      {path ? (
        <path d={path} transform="translate(4 5) scale(.91)" fill="#fff" fillRule="evenodd" />
      ) : (
        <text x="26" y="34" textAnchor="middle" fill="white" fontSize="20">
          {club.name.slice(0, 2)}
        </text>
      )}
    </svg>
  );
}
export function Clubs({
  clubs,
  value,
  change,
  all,
  label = '球団',
}: {
  clubs: readonly Club[];
  value: string;
  change: (id: string) => void;
  all?: string;
  label?: string;
}) {
  return (
    <div className="club-strip" role="group" aria-label={label}>
      {all !== undefined && (
        <button aria-pressed={value === all} onClick={() => change(all)}>
          全球団
        </button>
      )}
      {clubs.map((t) => (
        <button
          key={t.clubId}
          title={t.name}
          aria-label={t.name}
          aria-pressed={value === t.clubId}
          onClick={() => change(t.clubId)}
        >
          <Crest club={t} />
          <span>{t.name.slice(0, 2)}</span>
        </button>
      ))}
    </div>
  );
}
export function Choices<T extends string>({
  label,
  options,
  value,
  change,
  disabled,
}: {
  label: string;
  options: ReadonlyArray<readonly [T, string]>;
  value: T;
  change: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="option-strip" role="group" aria-label={label}>
      {options.map(([id, name]) => (
        <button key={id} disabled={disabled} aria-pressed={id === value} onClick={() => change(id)}>
          {name}
        </button>
      ))}
    </div>
  );
}
export function YearArrows({
  years,
  value,
  change,
  career,
}: {
  years: number[];
  value: number;
  change: (year: number) => void;
  career?: boolean;
}) {
  const at = years.indexOf(value);
  return (
    <div className="option-strip" role="group" aria-label="年度">
      <button disabled={at <= 0} aria-label="前年度" onClick={() => change(years[at - 1]!)}>
        ◀
      </button>
      <button aria-pressed={!career} onClick={() => change(value)}>
        {value}年度
      </button>
      <button
        disabled={at < 0 || at >= years.length - 1}
        aria-label="次年度"
        onClick={() => change(years[at + 1]!)}
      >
        ▶
      </button>
    </div>
  );
}
