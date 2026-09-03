/**
 * Course code -> display metadata. A code is `<family><cohort>` (e.g. `SB04`
 * is the "SB" family's fourth cohort). Families derive a default cohort name
 * ("Sandbox Cohort 04"); `COURSES` only needs an entry to override that name
 * or to flag a course as active — most archived courses need no entry at
 * all. A code whose family isn't registered degrades to the code itself,
 * shown verbatim and inactive.
 */

import { usesFixtureContent } from "../util/contentRoot";
import { FIXTURE_COURSES, FIXTURE_FAMILIES } from "../fixtures/data/courses";

export interface CourseFamily {
  name: string;
}

export interface CourseOverride {
  name?: string;
  active?: boolean;
}

const SITE_FAMILIES: Record<string, CourseFamily> = {
  SB: { name: "Sandbox" },
  WD: { name: "Web Development" },
};

const SITE_COURSES: Record<string, CourseOverride> = {
  SB06: { active: true },
};

// The roster travels with the corpus: a fixture build reads the fixture
// lectures, so it reads the fixture roster too.
const FAMILIES = usesFixtureContent() ? FIXTURE_FAMILIES : SITE_FAMILIES;
const COURSES = usesFixtureContent() ? FIXTURE_COURSES : SITE_COURSES;

export interface CourseInfo {
  code: string;
  name: string;
  active: boolean;
}

/** Metadata for a course code, degrading gracefully for unknown families. */
export function courseInfo(code: string): CourseInfo {
  const upperCode = code.toUpperCase();
  const override = COURSES[upperCode];
  const familyPrefix = upperCode.match(/^[A-Z]+/)?.[0] ?? upperCode;
  const cohort = upperCode.slice(familyPrefix.length);
  const family = FAMILIES[familyPrefix];
  const name =
    override?.name ?? (family ? `${family.name} Cohort ${cohort}` : upperCode);
  return { code: upperCode, name, active: override?.active ?? false };
}
