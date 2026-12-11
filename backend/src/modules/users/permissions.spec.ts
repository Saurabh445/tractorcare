import { isPermissionKey, PERMISSION_DEFINITIONS } from './permissions.js';

describe('permission registry', () => {
  it('has unique keys in the form area.action', () => {
    const keys = PERMISSION_DEFINITIONS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key).toMatch(/^[a-z]+(\.[a-z]+)+$/);
  });

  it('gives every permission a group and a description for the role editor', () => {
    for (const p of PERMISSION_DEFINITIONS) {
      expect(p.group.length).toBeGreaterThan(0);
      expect(p.description.length).toBeGreaterThan(0);
    }
  });

  it('recognises only registered keys', () => {
    expect(isPermissionKey('settings.read')).toBe(true);
    expect(isPermissionKey('settings.nuke')).toBe(false);
    expect(isPermissionKey('')).toBe(false);
  });
});
