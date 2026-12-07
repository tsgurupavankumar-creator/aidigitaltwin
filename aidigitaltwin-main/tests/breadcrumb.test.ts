import test from 'node:test';
import assert from 'node:assert/strict';
import { getBreadcrumb } from '../src/lib/ui/breadcrumb';

test('breadcrumb never shows database ids', () => {
  assert.equal(getBreadcrumb('/student/courses/cmxdakfhr000a6b7dokb5w8r9/concepts/cmxdapl9c007axs7dimyydkw2'), 'STUDENT / COURSES / COURSE / CONCEPTS / CONCEPT');
  assert.equal(getBreadcrumb('/student/quizzes/cmxdapl09001gxs7dws2a5wv4/result'), 'STUDENT / QUIZZES / QUIZ / RESULT');
  assert.equal(getBreadcrumb('/student/tutor/cmxdapl9c007axs7dimyydkw2'), 'STUDENT / TUTOR / CONCEPT');
  assert.equal(getBreadcrumb('/faculty/courses/123e4567-e89b-12d3-a456-426614174000/resources'), 'FACULTY / COURSES / COURSE / RESOURCES');
  assert.equal(getBreadcrumb('/student/study-plan'), 'STUDENT / STUDY PLAN');
  assert.equal(getBreadcrumb('/'), 'HOME');
});
