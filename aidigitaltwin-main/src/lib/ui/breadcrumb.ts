// Turns a pathname into the top-bar breadcrumb. Database ids (cuid / uuid / long hex) are never shown
// to users; they are replaced by what the segment is, based on the segment before it.
const ID_SEGMENT = /^(?:c[a-z0-9]{20,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24,})$/i;
const LABEL_FOR_PARENT: Record<string, string> = {
  courses: 'COURSE',
  concepts: 'CONCEPT',
  tutor: 'CONCEPT',
  quizzes: 'QUIZ',
  students: 'STUDENT',
  assignments: 'ASSIGNMENT',
  syllabus: 'SYLLABUS',
};

export function isIdSegment(segment: string): boolean {
  return ID_SEGMENT.test(segment);
}

export function getBreadcrumb(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 0) return 'HOME';
  return parts
    .map((part, index) => (isIdSegment(part) ? LABEL_FOR_PARENT[parts[index - 1] ?? ''] ?? 'DETAIL' : part.toUpperCase().replace(/-/g, ' ')))
    .join(' / ');
}
