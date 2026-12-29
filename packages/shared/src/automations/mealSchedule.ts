// "Dinner at 8": work backwards from the serving time so every dish ends on
// time without two steps claiming the same burner, cooker or pair of hands.

export type Resource = 'burner' | 'cooker' | 'hands' | 'wait';
export interface DishStep { text: string; minutes: number; resource: Resource }
export interface Dish { id: string; title: string; steps: DishStep[] }
export interface MealEvent extends DishStep { dishId: string; dishTitle: string; start: number; end: number }
export interface MealPlanTimeline { startAt: number; serveAt: number; events: MealEvent[] }

/** A cooker sits on a burner while it works. */
const USES: Record<Resource, Array<'burner' | 'cooker' | 'hands'>> = {
  burner: ['burner'], cooker: ['cooker', 'burner'], hands: ['hands'], wait: [],
};

/** Times are minutes on any common clock (for example, minutes from midnight). */
export function scheduleMeal(input: { serveAt: number; burners: number; cookers: number; dishes: Dish[] }): MealPlanTimeline {
  const capacity = { burner: Math.max(1, input.burners), cooker: Math.max(1, input.cookers), hands: 1 };
  const events: MealEvent[] = [];
  const busyAt = (kind: 'burner' | 'cooker' | 'hands', start: number, end: number) => {
    const overlapping = events.filter((e) => USES[e.resource].includes(kind) && e.start < end && e.end > start);
    // Peak concurrency inside the window, not just the number of overlaps.
    const points = [start, ...overlapping.map((e) => e.start).filter((p) => p > start)];
    return Math.max(0, ...points.map((p) => overlapping.filter((e) => e.start <= p && e.end > p).length));
  };
  const fits = (resource: Resource, start: number, end: number) => USES[resource].every((k) => busyAt(k, start, end) < capacity[k]);
  const total = (d: Dish) => d.steps.reduce((n, s) => n + s.minutes, 0);
  for (const dish of [...input.dishes].sort((a, b) => total(b) - total(a))) {
    let cursor = input.serveAt;
    for (const step of [...dish.steps].reverse()) {
      let end = cursor;
      while (!fits(step.resource, end - step.minutes, end)) {
        // Jump to the latest earlier moment at which something frees up.
        end = Math.max(...events.map((e) => e.start).filter((s) => s < end));
      }
      const start = end - step.minutes;
      events.push({ ...step, dishId: dish.id, dishTitle: dish.title, start, end });
      cursor = start;
    }
  }
  events.sort((a, b) => a.start - b.start || a.end - b.end);
  return { serveAt: input.serveAt, startAt: events[0]?.start ?? input.serveAt, events };
}

const AHEAD_MINUTES = 180;

/** Read how long a recipe step takes and what it occupies. */
export function inferStep(step: { text: string; timerSeconds: number | null }): DishStep & { ahead: boolean } {
  const text = step.text;
  const t = text.toLowerCase();
  const resource: Resource = /pressure ?cook|\bcooker\b|whistle/.test(t)
    ? 'cooker'
    : /\b(boil|fry|saut[eé]|simmer|cook|heat|roast|temper|steam|toast|bake|flame|stove|pan)\w*/.test(t)
      ? 'burner'
      : /\b(soak|rest|marinat|refrigerat|chill|cool|ferment|proof|set aside|leave)\w*/.test(t)
        ? 'wait'
        : 'hands';
  let minutes = step.timerSeconds ? Math.ceil(step.timerSeconds / 60) : 0;
  if (!minutes) {
    const hours = t.match(/(\d+)\s*(?:-\s*\d+\s*)?hour/);
    const mins = t.match(/(\d+)\s*(?:-\s*(\d+)\s*)?min/);
    const whistles = t.match(/(\d+)\s*(?:-\s*\d+\s*)?whistle/);
    if (hours) minutes = Number(hours[1]) * 60;
    else if (mins) minutes = Number(mins[2] ?? mins[1]);
    else if (whistles) minutes = 5 + Number(whistles[1]) * 4;
    else if (/overnight/.test(t)) minutes = 480;
    else minutes = resource === 'cooker' ? 20 : resource === 'burner' ? 8 : 5;
  }
  return { text, resource, minutes, ahead: minutes > AHEAD_MINUTES };
}
