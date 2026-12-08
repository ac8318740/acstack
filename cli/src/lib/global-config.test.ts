import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  HOST_AXES,
  ConfigValidationError,
  readGlobalConfig,
  writeGlobalConfig,
  parseValue,
  setKey,
  getKey,
  unsetKey,
  type GlobalConfig,
} from './global-config.js';

let root: string;
let configFile: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'acstack-global-config-'));
  configFile = join(root, 'config.json');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('HOST_AXES', () => {
  it('declares the seven host axes with kind, required and allowed values', () => {
    const byKey = Object.fromEntries(HOST_AXES.map(a => [a.key, a]));

    // One boolean per orchestrator, each required in its own right: a host can
    // have both installed, or neither, and declaring one says nothing about
    // the other.
    expect(byKey['host.orchestrators.herdr']).toMatchObject({
      required: true,
      kind: 'boolean',
    });
    expect(byKey['host.browser.remote']).toMatchObject({ required: true, kind: 'boolean' });
    expect(byKey['host.browser.headless']).toMatchObject({ required: true, kind: 'boolean' });
    expect(byKey['host.browser.local']).toMatchObject({ required: true, kind: 'boolean' });
    expect(byKey['host.preview.tailscale_serve']).toMatchObject({
      required: false,
      kind: 'boolean',
    });
    // ACStack works without the terminal workspace, so this is never
    // required. It is recorded all the same, so a declined offer and an
    // unanswered one stop looking identical.
    expect(byKey['host.terminal_workspace']).toMatchObject({
      required: false,
      kind: 'boolean',
    });
    expect(byKey['host.element_picker']).toMatchObject({
      required: false,
      kind: 'enum',
      values: ['stagewise', 'none'],
    });

    expect(HOST_AXES).toHaveLength(7);
  });

  it('no longer declares the single host.orchestrator enum axis', () => {
    expect(HOST_AXES.map(a => a.key)).not.toContain('host.orchestrator');
  });
});

describe('readGlobalConfig', () => {
  it('returns an empty object when the file does not exist', () => {
    expect(readGlobalConfig(configFile)).toEqual({});
  });

  it('parses an existing JSON config file', () => {
    writeGlobalConfig({ foo: 'bar', host: { orchestrators: { herdr: true } } }, configFile);
    expect(readGlobalConfig(configFile)).toEqual({
      foo: 'bar',
      host: { orchestrators: { herdr: true } },
    });
  });
});

describe('writeGlobalConfig', () => {
  it('creates parent directories that do not yet exist', () => {
    const nestedFile = join(root, 'nested', 'dir', 'config.json');
    expect(existsSync(join(root, 'nested'))).toBe(false);

    writeGlobalConfig({ a: 1 }, nestedFile);

    expect(existsSync(nestedFile)).toBe(true);
    expect(JSON.parse(readFileSync(nestedFile, 'utf-8'))).toEqual({ a: 1 });
  });

  it('writes the config as nested JSON, not flattened dotted keys', () => {
    writeGlobalConfig({ host: { browser: { remote: true } } }, configFile);
    const raw = JSON.parse(readFileSync(configFile, 'utf-8')) as GlobalConfig;
    expect(raw).toEqual({ host: { browser: { remote: true } } });
    expect(raw['host.browser.remote']).toBeUndefined();
  });
});

describe('parseValue: host.* enum axes', () => {
  it('accepts allowed values for host.element_picker', () => {
    expect(parseValue('host.element_picker', 'stagewise')).toBe('stagewise');
    expect(parseValue('host.element_picker', 'none')).toBe('none');
  });

  it('rejects an unknown value for host.element_picker', () => {
    expect(() => parseValue('host.element_picker', 'bogus')).toThrow(ConfigValidationError);
  });
});

describe('parseValue: host.* boolean axes', () => {
  const booleanKeys = [
    'host.orchestrators.herdr',
    'host.browser.remote',
    'host.browser.headless',
    'host.browser.local',
    'host.preview.tailscale_serve',
    'host.terminal_workspace',
  ];

  for (const key of booleanKeys) {
    it(`coerces truthy string forms to boolean true for ${key}`, () => {
      for (const raw of ['true', 'yes', 'on', 'TRUE', 'Yes', 'ON']) {
        expect(parseValue(key, raw)).toBe(true);
      }
    });

    it(`coerces falsy string forms to boolean false for ${key}`, () => {
      for (const raw of ['false', 'no', 'off', 'FALSE', 'No', 'OFF']) {
        expect(parseValue(key, raw)).toBe(false);
      }
    });

    it(`rejects a non-boolean value for ${key} and names the boolean spellings`, () => {
      expect(() => parseValue(key, 'maybe')).toThrow(ConfigValidationError);
      try {
        parseValue(key, 'maybe');
        throw new Error('expected parseValue to throw');
      } catch (err) {
        const message = (err as Error).message;
        expect(message).toContain('boolean');
        expect(message).toContain('true');
        expect(message).toContain('false');
      }
    });
  }
});

describe('host.orchestrator is no longer an axis', () => {
  // The single enum axis was replaced by one boolean per orchestrator, so the
  // old key is not deprecated-but-tolerated: it is an unknown key like any
  // other typo, and is rejected the same way on every path that names a key.
  const oldKeyIsUnknown = (act: () => unknown): void => {
    expect(act).toThrow(ConfigValidationError);
    try {
      act();
      throw new Error('expected the call to throw');
    } catch (err) {
      const message = (err as Error).message;
      // Quoted, because the bare string is a prefix of the two new keys and
      // so appears in the allowed-keys list of every unknown-key message.
      expect(message).toContain('Unknown config key "host.orchestrator"');
      expect(message).toContain('host.orchestrators.herdr');
    }
  };

  it('rejects parseValue for host.orchestrator', () => {
    oldKeyIsUnknown(() => parseValue('host.orchestrator', 'herdr'));
  });

  it('rejects setKey for host.orchestrator', () => {
    oldKeyIsUnknown(() => setKey({}, 'host.orchestrator', 'herdr'));
  });

  it('rejects getKey for host.orchestrator', () => {
    oldKeyIsUnknown(() => getKey({ host: { orchestrator: 'herdr' } }, 'host.orchestrator'));
  });

  it('rejects unsetKey for host.orchestrator', () => {
    oldKeyIsUnknown(() => unsetKey({ host: { orchestrator: 'herdr' } }, 'host.orchestrator'));
  });
});

describe('parseValue: unknown host key', () => {
  it('rejects an unknown host.* key and names the allowed keys', () => {
    expect(() => parseValue('host.bogus', 'x')).toThrow(ConfigValidationError);
    try {
      parseValue('host.bogus', 'x');
      throw new Error('expected parseValue to throw');
    } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain('host.orchestrators.herdr');
      expect(message).toContain('host.browser.remote');
      expect(message).toContain('host.browser.headless');
      expect(message).toContain('host.browser.local');
      expect(message).toContain('host.element_picker');
      expect(message).toContain('host.preview.tailscale_serve');
    }
  });
});

describe('parseValue: non-host keys', () => {
  it('coerces boolean-looking strings for non-host keys', () => {
    expect(parseValue('editor', 'true')).toBe(true);
    expect(parseValue('editor', 'false')).toBe(false);
  });

  it('coerces numeric strings for non-host keys', () => {
    expect(parseValue('retries', '3')).toBe(3);
  });

  it('leaves other strings as-is for non-host keys', () => {
    expect(parseValue('editor', 'vim')).toBe('vim');
  });
});

describe('setKey', () => {
  it('sets a nested host.* value from a dotted path without mutating the input', () => {
    const before: Record<string, unknown> = {};
    const after = setKey(before, 'host.orchestrators.herdr', true);

    expect(before).toEqual({});
    expect(after).toEqual({ host: { orchestrators: { herdr: true } } });
  });

  it('sets a deeply nested host.* value', () => {
    const after = setKey({}, 'host.browser.remote', true);
    expect(after).toEqual({ host: { browser: { remote: true } } });
  });

  it('merges into an existing host section without clobbering sibling axes', () => {
    const existing = { host: { orchestrators: { herdr: true } } };
    const after = setKey(existing, 'host.browser.remote', true);
    expect(after).toEqual({
      host: { orchestrators: { herdr: true }, browser: { remote: true } },
    });
  });

  it('throws ConfigValidationError for an unknown host.* key', () => {
    expect(() => setKey({}, 'host.bogus', 'x')).toThrow(ConfigValidationError);
  });

  it('preserves existing non-host top-level keys', () => {
    const existing = { editor: 'vim' };
    const after = setKey(existing, 'host.orchestrators.herdr', true);
    expect(after).toEqual({ editor: 'vim', host: { orchestrators: { herdr: true } } });
  });
});

describe('getKey', () => {
  it('returns status "set" with the whole host object when reading "host"', () => {
    const config = { host: { orchestrators: { herdr: true }, browser: { remote: true } } };
    expect(getKey(config, 'host')).toEqual({
      status: 'set',
      value: { orchestrators: { herdr: true }, browser: { remote: true } },
    });
  });

  it('returns status "unset" with required true when reading "host" and no section exists', () => {
    expect(getKey({}, 'host')).toEqual({ status: 'unset', required: true });
  });

  it('returns status "set" with the value for a set nested axis', () => {
    const config = { host: { orchestrators: { herdr: true } } };
    expect(getKey(config, 'host.orchestrators.herdr')).toEqual({ status: 'set', value: true });
  });

  it('returns status "unset" with required true for an unset required axis', () => {
    expect(getKey({}, 'host.orchestrators.herdr')).toEqual({ status: 'unset', required: true });
  });

  it('returns status "unset" with required false for an unset optional axis', () => {
    expect(getKey({}, 'host.preview.tailscale_serve')).toEqual({
      status: 'unset',
      required: false,
    });
  });

  it('returns the set value for a deeply nested boolean axis', () => {
    const config = { host: { browser: { remote: true } } };
    expect(getKey(config, 'host.browser.remote')).toEqual({ status: 'set', value: true });
  });
});

describe('unsetKey', () => {
  it('removes a set nested axis, keeps siblings, and does not mutate the input', () => {
    const before = { host: { orchestrators: { herdr: true }, browser: { remote: true } } };

    const result = unsetKey(before, 'host.orchestrators.herdr');

    expect(result).toEqual({
      config: { host: { orchestrators: {}, browser: { remote: true } } },
      removed: true,
    });
    expect(before).toEqual({
      host: { orchestrators: { herdr: true }, browser: { remote: true } },
    });
  });

  it('keeps sibling axes when removing one leaf under a shared parent', () => {
    const before = { host: { browser: { remote: true, headless: false } } };

    const result = unsetKey(before, 'host.browser.remote');

    expect(result).toEqual({
      config: { host: { browser: { headless: false } } },
      removed: true,
    });
  });

  it('reports removed: false and leaves config unchanged when the leaf is absent but the parent exists', () => {
    const before = { host: { browser: { headless: true } } };

    const result = unsetKey(before, 'host.browser.remote');

    expect(result).toEqual({
      config: { host: { browser: { headless: true } } },
      removed: false,
    });
  });

  it('reports removed: false and does not create an empty parent when the parent is absent', () => {
    const before = { host: { orchestrators: { herdr: true } } };

    const result = unsetKey(before, 'host.browser.remote');

    expect(result).toEqual({
      config: { host: { orchestrators: { herdr: true } } },
      removed: false,
    });
    expect(result.config.host).not.toHaveProperty('browser');
  });

  it('reports removed: false with an empty config unchanged when nothing is set', () => {
    const result = unsetKey({}, 'host.orchestrators.herdr');
    expect(result).toEqual({ config: {}, removed: false });
  });

  it('removes the whole host section for the bare key "host"', () => {
    const before = {
      editor: 'vim',
      host: { orchestrators: { herdr: true }, browser: { remote: true } },
    };

    const result = unsetKey(before, 'host');

    expect(result).toEqual({ config: { editor: 'vim' }, removed: true });
  });

  it('throws ConfigValidationError for an unknown host.* axis, listing allowed keys', () => {
    expect(() => unsetKey({}, 'host.bogus')).toThrow(ConfigValidationError);
    try {
      unsetKey({}, 'host.bogus');
      throw new Error('expected unsetKey to throw');
    } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain('host.orchestrators.herdr');
      expect(message).toContain('host.browser.remote');
      expect(message).toContain('host.browser.headless');
      expect(message).toContain('host.browser.local');
      expect(message).toContain('host.element_picker');
      expect(message).toContain('host.preview.tailscale_serve');
    }
  });
});

describe('round-trip: set, write, read back, get', () => {
  it('preserves a nested boolean value across a full write/read cycle', () => {
    let config = readGlobalConfig(configFile);
    config = setKey(config, 'host.browser.remote', parseValue('host.browser.remote', 'yes'));
    writeGlobalConfig(config, configFile);

    const reloaded = readGlobalConfig(configFile);
    expect(getKey(reloaded, 'host.browser.remote')).toEqual({ status: 'set', value: true });

    const raw = JSON.parse(readFileSync(configFile, 'utf-8')) as GlobalConfig;
    expect(raw).toEqual({ host: { browser: { remote: true } } });
  });

  it('keeps existing non-host top-level keys alongside a newly set host section', () => {
    writeGlobalConfig({ editor: 'vim', retries: 3 }, configFile);
    let config = readGlobalConfig(configFile);
    config = setKey(config, 'host.orchestrators.herdr', parseValue('host.orchestrators.herdr', 'yes'));
    writeGlobalConfig(config, configFile);

    const reloaded = readGlobalConfig(configFile);
    expect(reloaded).toEqual({
      editor: 'vim',
      retries: 3,
      host: { orchestrators: { herdr: true } },
    });
  });

  it('preserves true and false booleans across a write/read cycle', () => {
    let config = readGlobalConfig(configFile);
    config = setKey(config, 'host.orchestrators.herdr', parseValue('host.orchestrators.herdr', 'true'));
    config = setKey(config, 'host.browser.local', parseValue('host.browser.local', 'no'));
    writeGlobalConfig(config, configFile);

    const reloaded = readGlobalConfig(configFile);
    expect(getKey(reloaded, 'host.orchestrators.herdr')).toEqual({ status: 'set', value: true });
    expect(getKey(reloaded, 'host.browser.local')).toEqual({ status: 'set', value: false });

    const raw = JSON.parse(readFileSync(configFile, 'utf-8')) as GlobalConfig;
    expect(raw).toEqual({ host: { orchestrators: { herdr: true }, browser: { local: false } } });
  });
});
