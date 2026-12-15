// Reactions on direct messages: one per person per message, replaced or taken back, with the
// same counts shown to both people in the conversation.
import { beforeAll, describe, expect, it } from 'vitest';
import { classroom, prepare } from '../helpers/index.js';

beforeAll(async () => {
  await prepare();
});

const open = async (from, to) => (await from.post('/api/messages/conversations', { userId: to.user.id })).body.data.id;

describe('message reactions', () => {
  it('adds, switches and takes back one reaction per person per message', async () => {
    const { teacher, students } = await classroom(1);
    const id = await open(students[0], teacher);
    const sent = (await students[0].post(`/api/messages/conversations/${id}/messages`, { body: 'I finished the exercise.' })).body.data;

    // Kudos from the teacher.
    const first = await teacher.put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'KUDOS' });
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ messageId: sent.id, conversationId: id });
    expect(first.body.data.reactions).toEqual([{ kind: 'KUDOS', count: 1, mine: true }]);

    // The student sees the same count — but it is not theirs.
    const thread = (await students[0].get(`/api/messages/conversations/${id}`)).body.data;
    expect(thread.messages[0].reactions).toEqual([{ kind: 'KUDOS', count: 1, mine: false }]);

    // Choosing another reaction replaces the first.
    const switched = await teacher.put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'LOVE' });
    expect(switched.body.data.reactions).toEqual([{ kind: 'LOVE', count: 1, mine: true }]);

    // The same reaction again takes it back.
    const toggled = await teacher.put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'LOVE' });
    expect(toggled.body.data.reactions).toEqual([]);

    // And so does a plain delete.
    await teacher.put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'CLAP' });
    const removed = await teacher.delete(`/api/messages/messages/${sent.id}/reactions`);
    expect(removed.body.data.reactions).toEqual([]);
  });

  it('counts everyone together and refuses reactions it does not know', async () => {
    const { teacher, students } = await classroom(1);
    const id = await open(students[0], teacher);
    const sent = (await teacher.post(`/api/messages/conversations/${id}/messages`, { body: 'Well done.' })).body.data;

    await students[0].put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'KUDOS' });
    const both = await teacher.put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'KUDOS' });
    expect(both.body.data.reactions).toEqual([{ kind: 'KUDOS', count: 2, mine: true }]);
    // Two kinds can sit under one message, in picker order.
    await students[0].put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'HAHA' });
    const mixed = (await teacher.get(`/api/messages/conversations/${id}`)).body.data.messages[0].reactions;
    expect(mixed).toEqual([
      { kind: 'KUDOS', count: 1, mine: true },
      { kind: 'HAHA', count: 1, mine: false },
    ]);

    expect((await students[0].put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'THUMBS_UP' })).status).toBe(422);
    expect((await students[0].put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'kudos' })).status).toBe(422);
  });

  it('keeps reactions inside the conversation and off deleted messages', async () => {
    const { teacher, students } = await classroom(2);
    const id = await open(students[0], teacher);
    const sent = (await students[0].post(`/api/messages/conversations/${id}/messages`, { body: 'Private' })).body.data;
    await teacher.put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'WOW' });

    // A stranger to the conversation cannot react or even see the message.
    expect((await students[1].put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'WOW' })).status).toBe(404);
    expect((await students[1].get(`/api/messages/conversations/${id}`)).status).toBe(404);

    // A deleted message carries no reactions.
    expect((await students[0].delete(`/api/messages/messages/${sent.id}`)).status).toBe(204);
    const thread = (await teacher.get(`/api/messages/conversations/${id}`)).body.data;
    expect(thread.messages[0]).toMatchObject({ deleted: true, reactions: [] });
    expect((await teacher.put(`/api/messages/messages/${sent.id}/reactions`, { kind: 'WOW' })).status).toBe(404);
  });
});
