import { expect, it } from 'vitest';
import { CONTAINED_MISSION_ORG } from './contained-mission-org.js';

it('pins and freezes the osborn-studio GitHub identities', () => {
  expect(CONTAINED_MISSION_ORG).toEqual({
    publisherAppId: 5620012,
    publisherActorId: 352680398,
    mergerAppId: 5620091,
    mergerActorId: 352681958,
    actionsAppId: 15368,
    watcherActorId: 243772068,
  });
  expect(Object.isFrozen(CONTAINED_MISSION_ORG)).toBe(true);
});
