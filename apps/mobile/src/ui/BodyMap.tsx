import type { MuscleLoadLevel } from '@volt/calculations';
import { muscleLoadScale } from '@volt/design-tokens';
import Svg, { Ellipse, G, Rect } from 'react-native-svg';
import { colors } from './theme';

export type BodyFigure = 'male' | 'female';
export type BodyView = 'front' | 'back';

/**
 * Оригинальная схематичная модель тела из простых фигур (эллипсы и прямоугольники).
 * Каждая зона привязана к id группы мышц из каталога. Цвет зоны — уровень нагрузки;
 * подпись уровня всегда выводится текстом рядом с картой (цвет не единственный носитель смысла).
 */
interface Zone {
  muscleId: string;
  shapes: Shape[];
}

type Shape =
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; r: number };

interface Proportions {
  /** Полуширина плеч. */
  s: number;
  /** Полуширина талии. */
  w: number;
  /** Полуширина таза. */
  h: number;
}

const PROPORTIONS: Record<BodyFigure, Proportions> = {
  male: { s: 46, w: 28, h: 30 },
  female: { s: 40, w: 24, h: 35 },
};

const C = 100;
const pair = (dx: number, f: (x: number) => Shape): Shape[] => [f(C - dx), f(C + dx)];
const el = (cx: number, cy: number, rx: number, ry: number): Shape => ({
  kind: 'ellipse',
  cx,
  cy,
  rx,
  ry,
});
const rect = (x: number, y: number, w: number, h: number, r = 6): Shape => ({
  kind: 'rect',
  x,
  y,
  w,
  h,
  r,
});

/** Нейтральный силуэт: голова, торс, руки, ноги. */
function silhouette(p: Proportions): Shape[] {
  return [
    el(C, 30, 17, 20),
    rect(C - 8, 46, 16, 14, 4),
    rect(C - p.s + 6, 58, (p.s - 6) * 2, 34, 16),
    rect(C - p.w - 2, 86, (p.w + 2) * 2, 64, 10),
    rect(C - p.h, 140, p.h * 2, 32, 14),
    ...pair(p.s + 2, (x) => el(x, 104, 9, 24)),
    ...pair(p.s + 6, (x) => el(x, 142, 8, 22)),
    ...pair(p.s + 8, (x) => el(x, 172, 6, 9)),
    ...pair(p.h - 13, (x) => el(x, 206, 14, 42)),
    ...pair(p.h - 15, (x) => el(x, 276, 10, 32)),
    ...pair(p.h - 15, (x) => el(x + (x < C ? -3 : 3), 314, 10, 6)),
  ];
}

function frontZones(p: Proportions): Zone[] {
  return [
    { muscleId: 'shoulders', shapes: pair(p.s - 5, (x) => el(x, 70, 11, 12)) },
    { muscleId: 'chest', shapes: pair(15, (x) => el(x, 80, 15, 12)) },
    { muscleId: 'biceps', shapes: pair(p.s + 2, (x) => el(x, 102, 7, 15)) },
    { muscleId: 'forearms', shapes: pair(p.s + 6, (x) => el(x, 140, 6, 17)) },
    { muscleId: 'abs', shapes: [rect(C - 12, 96, 24, 50, 7)] },
    { muscleId: 'obliques', shapes: pair(p.w - 5, (x) => el(x, 122, 6, 20)) },
    {
      muscleId: 'quadriceps',
      shapes: pair(p.h - 13, (x) => el(x + (x < C ? -2 : 2), 204, 11, 34)),
    },
    { muscleId: 'adductors', shapes: pair(6, (x) => el(x, 186, 5, 16)) },
  ];
}

function backZones(p: Proportions): Zone[] {
  return [
    { muscleId: 'traps', shapes: [el(C, 66, 20, 12)] },
    { muscleId: 'shoulders', shapes: pair(p.s - 5, (x) => el(x, 70, 11, 12)) },
    { muscleId: 'back', shapes: [rect(C - 10, 80, 20, 32, 6)] },
    { muscleId: 'lats', shapes: pair(p.w - 7, (x) => el(x + (x < C ? -3 : 3), 104, 10, 22)) },
    { muscleId: 'lower_back', shapes: [rect(C - 12, 118, 24, 24, 6)] },
    { muscleId: 'triceps', shapes: pair(p.s + 2, (x) => el(x, 102, 7, 15)) },
    { muscleId: 'forearms', shapes: pair(p.s + 6, (x) => el(x, 140, 6, 17)) },
    { muscleId: 'glutes', shapes: pair(p.h / 2 - 1, (x) => el(x, 160, p.h / 2, 15)) },
    { muscleId: 'hamstrings', shapes: pair(p.h - 13, (x) => el(x, 208, 11, 30)) },
    { muscleId: 'calves', shapes: pair(p.h - 15, (x) => el(x, 270, 9, 22)) },
  ];
}

export const MUSCLES_BY_VIEW: Record<BodyView, readonly string[]> = {
  front: frontZones(PROPORTIONS.male).map((z) => z.muscleId),
  back: backZones(PROPORTIONS.male).map((z) => z.muscleId),
};

function ShapeView({
  shape,
  fill,
  stroke,
  onPress,
}: {
  shape: Shape;
  fill: string;
  stroke?: string;
  onPress?: () => void;
}) {
  const common = { fill, stroke, strokeWidth: stroke ? 2.5 : 0, onPress };
  return shape.kind === 'ellipse' ? (
    <Ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} {...common} />
  ) : (
    <Rect
      x={shape.x}
      y={shape.y}
      width={shape.w}
      height={shape.h}
      rx={shape.r}
      ry={shape.r}
      {...common}
    />
  );
}

export function BodyMap({
  view,
  figure,
  levels,
  selected,
  onSelect,
  width = 160,
}: {
  view: BodyView;
  figure: BodyFigure;
  levels: ReadonlyMap<string, MuscleLoadLevel>;
  selected: string | null;
  onSelect: (muscleId: string) => void;
  width?: number;
}) {
  const p = PROPORTIONS[figure];
  const zones = view === 'front' ? frontZones(p) : backZones(p);
  return (
    <Svg
      width={width}
      height={(width * 330) / 200}
      viewBox="0 0 200 330"
      accessibilityLabel={view === 'front' ? 'Карта мышц, вид спереди' : 'Карта мышц, вид сзади'}
    >
      <G>
        {silhouette(p).map((s, i) => (
          <ShapeView key={`s${i}`} shape={s} fill={colors.surfaceSecondary} />
        ))}
      </G>
      {zones.map((z) => (
        <G key={z.muscleId}>
          {z.shapes.map((s, i) => (
            <ShapeView
              key={i}
              shape={s}
              fill={muscleLoadScale[levels.get(z.muscleId) ?? 'none'].color}
              stroke={selected === z.muscleId ? colors.textPrimary : undefined}
              onPress={() => onSelect(z.muscleId)}
            />
          ))}
        </G>
      ))}
    </Svg>
  );
}
