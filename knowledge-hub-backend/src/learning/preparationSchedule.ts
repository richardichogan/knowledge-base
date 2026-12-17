const WORKING_DAYS = 5;

/** Prepare Monday to Friday's sessions on the preceding evenings (Sunday to Thursday). */
export function learningPreparationSchedule(): { days: number[]; hour: number } {
  return { days: Array.from({ length: WORKING_DAYS }, (_, day) => day), hour: 22 };
}
