import type { CourseFamily, CourseOverride } from "../../data/courses";

// The fixture roster the e2e suite pins: one active course, two archived.
// Frozen — SB06 going active on the real site changes nothing here.

export const FIXTURE_FAMILIES: Record<string, CourseFamily> = {
  SB: { name: "Sandbox" },
};

export const FIXTURE_COURSES: Record<string, CourseOverride> = {
  SB04: { active: true },
};
