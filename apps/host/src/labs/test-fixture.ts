import type { LabFeature } from '@idx/protocol/config';

/**
 * IDX-708: a Labs row for TESTS only (unit tests and the hidden live check, `IDX_TEST_LABS=1`). It is not in
 * `LABS.features`, so no shipped build lists it; nothing reads it.
 */
export const LAB_TEST_FIXTURE: LabFeature = {
  id: 'test.fixture', name: 'Test switch', what: 'Used by the tests of Settings ▸ Chats ▸ Beta features; does nothing.',
  writes: 'Nothing.', since: '0.1.56', ships: 'off', limited: { kind: 'projects' },
};
export const LABS_TEST_ENV = 'IDX_TEST_LABS';
