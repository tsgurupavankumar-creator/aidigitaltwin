'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { BookOpen, Compass, Network } from 'lucide-react';
import { HairlineRule } from '@/components/ui/HairlineRule';
import { StateEmpty, StateError, StateLoading } from '@/components/student/TwinStates';
import type { EnrolledCourse } from '@/lib/ui/twin-types';

export default function MyCoursesPage() {
  const [courses, setCourses] = useState<EnrolledCourse[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadCourses = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/student/enrolled-courses', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Unable to load courses (HTTP ${res.status})`);
      }
      setCourses(Array.isArray(data.courses) ? data.courses : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load courses.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCourses();
  }, [loadCourses]);

  return (
    <main className="max-w-5xl mx-auto space-y-6">
      <div className="space-y-1">
        <span className="font-mono text-xs text-terracotta uppercase tracking-widest font-medium">
          ENROLLED COURSES
        </span>
        <h1 className="font-fraunces italic text-3xl text-ink-0">My Learning Courses</h1>
        <p className="text-sm text-ink-2">
          Open a course&apos;s dynamic syllabus tree, prerequisite twin graph, or adaptive diagnostic.
        </p>
      </div>

      <HairlineRule variant="terracotta" />

      {loading ? (
        <StateLoading label="Loading enrolled courses..." />
      ) : error ? (
        <StateError title="Unable to load courses" message={error} onRetry={() => void loadCourses()} />
      ) : courses.length === 0 ? (
        <StateEmpty
          title="No enrolled courses found"
          description="Enroll in a course to inspect its dynamic syllabus tree and digital twin graph."
          actionLabel="Go to Twin Dashboard"
          actionHref="/student/dashboard"
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {courses.map((course) => (
            <article
              key={course.id}
              className="rounded-md border border-paper-3 bg-paper-0 p-5 space-y-4 hover:border-terracotta/50 transition-colors"
            >
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-widest text-terracotta font-semibold">
                  {course.code}
                </p>
                <h2 className="font-fraunces text-xl text-ink-0">{course.name}</h2>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-paper-3">
                <Link
                  href={`/student/courses/${encodeURIComponent(course.id)}/syllabus`}
                  className="px-3 py-1.5 rounded-sm bg-terracotta text-paper-0 text-xs font-semibold hover:bg-[#B4512D] transition-colors inline-flex items-center gap-1.5"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Syllabus Tree</span>
                </Link>
                <Link
                  href={`/student/courses/${encodeURIComponent(course.id)}/twin`}
                  className="px-3 py-1.5 rounded-sm bg-paper-1 border border-paper-3 hover:border-terracotta text-xs font-semibold text-ink-0 transition-colors inline-flex items-center gap-1.5"
                >
                  <Network className="w-3.5 h-3.5 text-terracotta" />
                  <span>Twin Graph</span>
                </Link>
                <Link
                  href={`/student/diagnostic?courseId=${encodeURIComponent(course.id)}`}
                  className="px-3 py-1.5 rounded-sm bg-paper-0 border border-paper-3 hover:border-terracotta text-xs font-mono text-ink-1 transition-colors inline-flex items-center gap-1"
                >
                  <Compass className="w-3.5 h-3.5 text-terracotta" />
                  <span>Diagnostic</span>
                </Link>
                <Link
                  href={`/student/courses/${encodeURIComponent(course.id)}`}
                  className="text-xs font-mono text-ink-3 hover:text-ink-0 underline ml-auto"
                >
                  Uploaded PDFs →
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
