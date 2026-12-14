/** The quick tags an owner can tap when rating a job. The apps show them in the owner's language. */
export const REVIEW_TAGS = ['ON_TIME', 'EXPLAINED_WORK', 'FAIR_PRICE', 'CLEAN_WORK', 'POLITE'] as const;
export type ReviewTag = (typeof REVIEW_TAGS)[number];
