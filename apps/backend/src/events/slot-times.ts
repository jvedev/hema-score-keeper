/**
 * When each time slot starts, in minutes of the Event's day: the slots follow each other from the Event's start time,
 * and a slot's shift (moved by the Event admin on the day, spec 2026-12-08 section 3.5c) moves it and all later ones.
 * `slots` in schedule order.
 */
export function slotStartMinutes(
  slots: ReadonlyArray<{ id: string; durationMinutes: number; shiftMinutes: number }>,
  eventStartMinutes: number,
): Map<string, number> {
  const starts = new Map<string, number>();
  let minutes = eventStartMinutes;
  for (const slot of slots) {
    minutes += slot.shiftMinutes;
    starts.set(slot.id, minutes);
    minutes += slot.durationMinutes;
  }
  return starts;
}
