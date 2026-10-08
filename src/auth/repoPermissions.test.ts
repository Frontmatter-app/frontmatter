/**
 * Permissions from the repository, refined by a file.
 *
 * The invariant worth testing hardest is the direction: a rule may take access
 * away and may never hand it out. Get that backwards and the permissions file
 * becomes a way to grant yourself permissions by editing a file you already
 * have permission to edit.
 */
import { describe, expect, it } from 'vitest';
import {
  EMPTY_PERMISSIONS_FILE,
  ceilingFor,
  effectivePermissions,
  fileAccessFor,
  matchesGlob,
  parsePermissionsToml,
} from './repoPermissions';

describe('ceilingFor', () => {
  it('gives an admin everything', () => {
    const ceiling = ceilingFor('admin');
    expect(Object.values(ceiling).every(Boolean)).toBe(true);
  });

  it('lets a writer write but not administer', () => {
    const ceiling = ceilingFor('write');
    expect(ceiling.gitCommit).toBe(true);
    expect(ceiling.createFiles).toBe(true);
    // Inviting a collaborator is an administrative act the forge will refuse
    // from anybody else, whatever this app's interface offers.
    expect(ceiling.addToTeam).toBe(false);
  });

  it('refuses every write to a reader, and keeps what reading implies', () => {
    const ceiling = ceilingFor('read');
    expect(ceiling.gitCommit).toBe(false);
    expect(ceiling.createFiles).toBe(false);
    expect(ceiling.deleteFiles).toBe(false);
    // Having a local copy and getting your own work out are not writes.
    expect(ceiling.gitPull).toBe(true);
    expect(ceiling.export).toBe(true);
    expect(ceiling.offlineAccess).toBe(true);
  });
});

describe('effectivePermissions', () => {
  it('leaves the ceiling alone when there is no file', () => {
    expect(effectivePermissions(ceilingFor('write'))).toEqual(ceilingFor('write'));
  });

  it('lets a rule take something away', () => {
    const effective = effectivePermissions(ceilingFor('write'), {
      defaults: { deleteFiles: false },
      rules: [],
    });
    expect(effective.deleteFiles).toBe(false);
    expect(effective.createFiles).toBe(true);
  });

  it('never lets a rule hand something out', () => {
    // The invariant. A reader who writes `git_commit = true` into the file
    // still cannot commit.
    const effective = effectivePermissions(ceilingFor('read'), {
      defaults: {
        gitCommit: true,
        createFiles: true,
        deleteFiles: true,
        addToTeam: true,
      },
      rules: [],
    });
    expect(effective.gitCommit).toBe(false);
    expect(effective.createFiles).toBe(false);
    expect(effective.deleteFiles).toBe(false);
    expect(effective.addToTeam).toBe(false);
  });

  it('cannot promote a writer to an administrator', () => {
    const effective = effectivePermissions(ceilingFor('write'), {
      defaults: { addToTeam: true },
      rules: [],
    });
    expect(effective.addToTeam).toBe(false);
  });
});

describe('matchesGlob', () => {
  it('matches a literal path', () => {
    expect(matchesGlob('docs/guide.md', 'docs/guide.md')).toBe(true);
    expect(matchesGlob('docs/guide.md', 'docs/other.md')).toBe(false);
  });

  it('stops a single star at a directory boundary', () => {
    expect(matchesGlob('docs/*.md', 'docs/guide.md')).toBe(true);
    expect(matchesGlob('docs/*.md', 'docs/nested/guide.md')).toBe(false);
  });

  it('crosses directories with a double star', () => {
    expect(matchesGlob('docs/**', 'docs/guide.md')).toBe(true);
    expect(matchesGlob('docs/**', 'docs/a/b/guide.md')).toBe(true);
    expect(matchesGlob('docs/**', 'other/guide.md')).toBe(false);
  });

  it('matches zero directories for a middle double star', () => {
    expect(matchesGlob('docs/**/notes.md', 'docs/notes.md')).toBe(true);
    expect(matchesGlob('docs/**/notes.md', 'docs/a/b/notes.md')).toBe(true);
  });

  it('treats regex metacharacters as literals', () => {
    // A path is not a pattern. `notes.md` must not match `notesXmd`.
    expect(matchesGlob('notes.md', 'notesXmd')).toBe(false);
    expect(matchesGlob('a+b.md', 'a+b.md')).toBe(true);
  });

  it('matches nothing for a pattern that cannot compile', () => {
    expect(matchesGlob('[', 'anything')).toBe(false);
  });
});

describe('fileAccessFor', () => {
  const writer = ceilingFor('write');
  const reader = ceilingFor('read');

  it('allows everything by default', () => {
    expect(fileAccessFor('docs/guide.md', writer)).toEqual({
      see: true,
      write: true,
      revise: true,
    });
  });

  it('is bounded by the ceiling before any rule runs', () => {
    expect(fileAccessFor('docs/guide.md', reader).write).toBe(false);
  });

  it('applies a matching rule', () => {
    const file = { defaults: {}, rules: [{ paths: ['handbook/**'], write: false }] };
    expect(fileAccessFor('handbook/policy.md', writer, file).write).toBe(false);
    expect(fileAccessFor('docs/guide.md', writer, file).write).toBe(true);
  });

  it('lets a rule forbid revising without forbidding writing', () => {
    const file = { defaults: {}, rules: [{ paths: ['docs/**'], revise: false }] };
    const access = fileAccessFor('docs/guide.md', writer, file);
    expect(access.write).toBe(true);
    expect(access.revise).toBe(false);
  });

  it('cannot re-open what an earlier rule closed', () => {
    // Two rules disagreeing resolves to the stricter reading, so the meaning
    // of a file does not depend on the order somebody happened to write it in.
    const file = {
      defaults: {},
      rules: [
        { paths: ['docs/**'], write: false },
        { paths: ['docs/**'], write: true },
      ],
    };
    expect(fileAccessFor('docs/guide.md', writer, file).write).toBe(false);
  });

  it('ignores a leading ./ on the path', () => {
    const file = { defaults: {}, rules: [{ paths: ['docs/**'], see: false }] };
    expect(fileAccessFor('./docs/guide.md', writer, file).see).toBe(false);
  });

  it('allows everything for a document with no path', () => {
    expect(fileAccessFor(undefined, writer).write).toBe(true);
  });
});

describe('parsePermissionsToml', () => {
  it('reads defaults and rules', () => {
    const file = parsePermissionsToml(`
      # Who may do what in this repository.
      [defaults]
      delete_files = false
      export = true

      [[rules]]
      paths = ["handbook/**", "policies/*.md"]
      write = false

      [[rules]]
      path = "drafts/**"
      revise = false
    `);

    expect(file?.defaults).toEqual({ deleteFiles: false, export: true });
    expect(file?.rules).toHaveLength(2);
    expect(file?.rules[0].paths).toEqual(['handbook/**', 'policies/*.md']);
    expect(file?.rules[0].write).toBe(false);
    expect(file?.rules[1].paths).toEqual(['drafts/**']);
    expect(file?.rules[1].revise).toBe(false);
  });

  it('reads an empty file as no restrictions', () => {
    expect(parsePermissionsToml('')).toEqual(EMPTY_PERMISSIONS_FILE);
  });

  it('ignores comments, including after a value', () => {
    const file = parsePermissionsToml(`
      [defaults]
      delete_files = false # nobody deletes things
    `);
    expect(file?.defaults.deleteFiles).toBe(false);
  });

  it('keeps a hash inside a quoted string', () => {
    const file = parsePermissionsToml(`
      [[rules]]
      path = "docs/c#sharp.md"
      write = false
    `);
    expect(file?.rules[0].paths).toEqual(['docs/c#sharp.md']);
  });

  it('ignores a permission it has never heard of', () => {
    // A newer Frontmatter may write a key this build does not know; refusing
    // the whole file would take every other rule down with it.
    const file = parsePermissionsToml(`
      [defaults]
      delete_files = false
      time_travel = false
    `);
    expect(file?.defaults.deleteFiles).toBe(false);
  });

  it('ignores a table it has never heard of', () => {
    const file = parsePermissionsToml(`
      [experimental]
      whatever = true

      [defaults]
      delete_files = false
    `);
    expect(file?.defaults).toEqual({ deleteFiles: false });
  });

  it('refuses a line it cannot read', () => {
    // Null rather than a partial parse: the caller falls back to the forge
    // ceiling, which is the safe direction because the file could only ever
    // have made things stricter.
    expect(parsePermissionsToml('this is not toml')).toBeNull();
    expect(parsePermissionsToml('[defaults]\ndelete_files = 2026-01-01')).toBeNull();
  });
});
