export interface CoursewarePage {
  label: string;
  text: string;
  images?: string[];
}

export interface CoursewareReference {
  pages: CoursewarePage[];
  skipped?: "no-pdf-text";
}
