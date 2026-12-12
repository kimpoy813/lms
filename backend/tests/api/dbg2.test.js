import { describe, expect, it } from 'vitest';
import { prisma } from '../../src/db/prisma.js';
import { actor, uid } from '../helpers/index.js';

describe('debug2', () => {
  it('shows the counts', async () => {
    const platform = await actor('ADMIN', { platform: true });
    const created = await platform.post('/api/admin/schools', { code: uid('E').toUpperCase().slice(0, 8), name: 'Empty ' + uid() });
    const id = created.body.data.id;
    const counts = await prisma.school.findUnique({
      where: { id },
      include: { _count: { select: { users: true, classes: true, departments: true, campuses: true, sections: true, courses: true, programs: true, academicYears: true, gradingScales: true } } },
    });
    console.log('counts:', JSON.stringify(counts._count));
    const occupied = await prisma.campus.count({ where: { schoolId: id, OR: [{ departments: { some: {} } }, { sections: { some: {} } }] } });
    console.log('occupied campuses:', occupied);
    const del = await platform.delete(`/api/admin/schools/${id}`);
    console.log('delete:', del.status, JSON.stringify(del.body));
    expect(true).toBe(true);
  });
});
