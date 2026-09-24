/**
 * Single source of truth for "THE FUTURE ARCHIVE".
 *
 * Every word of copy, every label and every data point rendered by the
 * /future-archive experience is read from this file. Change your future
 * here — nothing else in src/components/future-archive needs to change.
 */

export interface ChapterNavItem {
  index: string;
  id: string;
  label: string;
}

export interface Landmark {
  id: string;
  label: string;
  caption: string;
  x: number; // 0–100, position on the stylized map
  y: number; // 0–100
}

export interface ResidenceSpace {
  id: string;
  label: string;
  caption: string;
  /** Drop a file at /public/future-archive/residence/<id>.jpg and set this to reveal it. */
  image?: string;
}

export interface DreamCar {
  index: string;
  make: string;
  model: string;
  tagline: string;
  detail: string;
  /** Drop a file at /public/future-archive/garage/<index>.jpg and set this to reveal it. */
  image?: string;
}

export interface TimelineMilestone {
  year: number;
  label: string;
  caption: string;
}

// Typed explicitly (not folded into `future`'s `as const`) because they
// carry an optional `image` field — an inline const-context literal would
// otherwise infer the property away entirely.
const residenceSpaces: ResidenceSpace[] = [
  { id: "exterior", label: "EXTERIOR", caption: "Glass, concrete, quiet." },
  { id: "interior", label: "INTERIOR", caption: "Nothing here by accident." },
  { id: "garage", label: "GARAGE", caption: "Where the mornings start." },
  { id: "office", label: "OFFICE", caption: "Where the discipline lives." },
  { id: "living", label: "LIVING", caption: "Where the day slows down." },
  {
    id: "evening",
    label: "EVENING",
    caption: "Where it all becomes worth it.",
  },
];

const dreamCars: DreamCar[] = [
  {
    index: "001",
    make: "FERRARI",
    model: "812 SUPERFAST",
    tagline: "Not owned yet. Not forgotten either.",
    detail: "A reminder, not a possession.",
  },
  {
    index: "002",
    make: "PORSCHE",
    model: "911 TURBO",
    tagline: "Discipline, in the shape of a machine.",
    detail: "Earned, not given.",
  },
];

export const future = {
  person: {
    fullName: "Darian Ahmeti",
    firstName: "DARIAN",
    lastName: "AHMETI",
    location: "Zürich, Switzerland",
    projectName: "THE FUTURE ARCHIVE",
    subtitle: "THE LIFE I BUILT",
  },

  nav: [
    { index: "01", id: "identity", label: "IDENTITY" },
    { index: "02", id: "freedom", label: "FREEDOM" },
    { index: "03", id: "career", label: "CAREER" },
    { index: "04", id: "zurich", label: "ZÜRICH" },
    { index: "05", id: "residence", label: "RESIDENCE" },
    { index: "06", id: "garage", label: "GARAGE" },
    { index: "07", id: "family", label: "FAMILY" },
    { index: "08", id: "future", label: "FUTURE" },
    { index: "09", id: "archive", label: "ARCHIVE" },
  ] satisfies ChapterNavItem[],

  opening: {
    kicker: "AN ARCHIVE OF THE LIFE I AM BUILDING.",
    lines: ["DARIAN AHMETI", "FUTURE ARCHIVE", "2040"],
    cta: "SCROLL TO ENTER",
  },

  identity: {
    kicker: "ARCHIVE / 01 / IDENTITY",
    heading: ["DARIAN", "AHMETI"],
    qualities: [
      "DISCIPLINED",
      "CALM",
      "CONFIDENT",
      "FOCUSED",
      "INDEPENDENT",
      "LOYAL",
      "SUCCESSFUL",
    ],
    statements: [
      "I am not trying to become someone else.",
      "I am building the person I want to become.",
    ],
  },

  freedom: {
    kicker: "ARCHIVE / 02 / FREEDOM",
    heading: ["FINANCIAL", "FREEDOM"],
    sequence: ["MONEY", "TIME", "CHOICE", "FAMILY", "FREEDOM", "HAPPINESS"],
    statements: [
      "Money was never the destination.",
      "The destination was freedom.",
    ],
  },

  career: {
    kicker: "ARCHIVE / 03 / CAREER",
    heading: ["INDEPENDENT", "INSURANCE ADVISOR"],
    steps: [
      "LEARNING",
      "EXPERIENCE",
      "KNOWLEDGE",
      "TRUST",
      "CLIENTS",
      "INDEPENDENCE",
    ],
    statements: ["Build knowledge.", "Build trust.", "Build independence."],
  },

  zurich: {
    kicker: "ARCHIVE / 04 / ZÜRICH",
    heading: "ZÜRICH",
    statements: ["Home.", "Zürich."],
    landmarks: [
      {
        id: "altstadt",
        label: "ALTSTADT",
        caption: "Where the city remembers itself.",
        x: 46,
        y: 58,
      },
      {
        id: "bahnhofstrasse",
        label: "BAHNHOFSTRASSE",
        caption: "Where discipline meets ambition.",
        x: 42,
        y: 47,
      },
      {
        id: "zurichsee",
        label: "ZÜRICHSEE",
        caption: "Where the pace finally slows down.",
        x: 58,
        y: 74,
      },
      {
        id: "uetliberg",
        label: "UETLIBERG",
        caption: "Where the whole city fits in one view.",
        x: 16,
        y: 62,
      },
      {
        id: "kreis5",
        label: "KREIS 5",
        caption: "Where the future gets built, block by block.",
        x: 27,
        y: 33,
      },
      {
        id: "limmat",
        label: "LIMMAT",
        caption: "Where I'll walk when I need to think.",
        x: 38,
        y: 40,
      },
    ] satisfies Landmark[],
  },

  residence: {
    kicker: "ARCHIVE / 05 / RESIDENCE",
    heading: "RESIDENCE",
    statements: ["I built a home.", "Not to impress. To belong."],
    spaces: residenceSpaces,
  },

  garage: {
    kicker: "ARCHIVE / 06 / GARAGE",
    heading: "GARAGE",
    statements: [
      "Not shown to impress.",
      "Shown because they were part of the vision from the start.",
    ],
    cars: dreamCars,
  },

  family: {
    kicker: "ARCHIVE / 07 / FAMILY",
    statement: "Everything else is secondary.",
    words: ["FAMILY", "HOME", "TIME", "MEMORIES", "HAPPINESS"],
    statements: ["Success means having someone to share it with."],
  },

  future: {
    kicker: "ARCHIVE / 08 / FUTURE",
    heading: "FUTURE",
    statements: ["Not promises.", "Milestones."],
    // Edit freely — none of these are guarantees, only markers on the way.
    milestones: [
      {
        year: 2026,
        label: "BUILD",
        caption: "Lay the foundation. Learn everything.",
      },
      { year: 2028, label: "MOMENTUM", caption: "Knowledge becomes trust." },
      { year: 2030, label: "INDEPENDENCE", caption: "Work on my own terms." },
      { year: 2035, label: "FREEDOM", caption: "Time belongs to me." },
      { year: 2040, label: "LIFE", caption: "The one I chose." },
    ] satisfies TimelineMilestone[],
  },

  archive: {
    kicker: "ARCHIVE / 09 / ARCHIVE",
    lines: [
      "I DIDN'T WANT A PERFECT LIFE.",
      "I WANTED A LIFE THAT WAS MINE.",
      "DARIAN",
      "THE FUTURE IS BUILT.",
    ],
  },

  easterEggs: {
    keepGoing: "KEEP GOING.",
    yearsBeforeResult: "NO ONE SEES THE YEARS BEFORE THE RESULT.",
  },
} as const;

export type Future = typeof future;
