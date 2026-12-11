// Fluister's own lint rules (SPEC §2, §3.2, §5.1, §5.7, §8.2). Each one is proven by a fixture file in
// test-support/lint-fixtures/ (lint-rules.test.ts). Paths are matched on the file name with forward slashes.
import { builtinModules } from 'node:module';
import path from 'node:path';

const NODE_BUILTINS = new Set(builtinModules.map((m) => m.replace(/^node:/, '')));
const posix = (f) => String(f).replace(/\\/g, '/');
const isTestFile = (f) => /\.(test|e2e)\.[cm]?[jt]sx?$/.test(f) || /\/test-support\//.test(f);
const isLocalTestFile = (f) => /\.local\.test\.[cm]?[jt]sx?$/.test(f);
const packageOf = (f) => /\/packages\/([^/]+)\/src\//.exec(f);

/** Calls `check(node, specifier)` for every static import, re-export, dynamic import and require. */
function moduleVisitors(check) {
  const lit = (n) => (n && n.type === 'Literal' && typeof n.value === 'string' ? n.value : null);
  return {
    ImportDeclaration: (n) => check(n, lit(n.source)),
    ExportNamedDeclaration: (n) => n.source && check(n, lit(n.source)),
    ExportAllDeclaration: (n) => check(n, lit(n.source)),
    ImportExpression: (n) => check(n, lit(n.source), n.source.type !== 'Literal'),
    CallExpression: (n) => {
      if (n.callee.type === 'Identifier' && n.callee.name === 'require' && n.arguments.length > 0) {
        check(n, lit(n.arguments[0]), n.arguments[0].type !== 'Literal');
      }
    },
    TSImportEqualsDeclaration: (n) => {
      if (n.moduleReference.type === 'TSExternalModuleReference') check(n, lit(n.moduleReference.expression));
    },
  };
}

const isBuiltin = (spec) => spec.startsWith('node:') || NODE_BUILTINS.has(spec.split('/')[0]);
const matches = (spec, name) => spec === name || spec.startsWith(`${name}/`);

/** SPEC §3.2: core imports nothing outside itself; platform → core; engines → core. Tests are exempt. */
const CORE_ALLOWED_PACKAGES = ['zod'];
const importBoundaries = {
  meta: {
    type: 'problem',
    docs: { description: 'Package import rules from SPEC §3.2' },
    messages: {
      leaves: "Relative import '{{spec}}' leaves packages/{{pkg}}; import other packages by name (@fluister/…).",
      absolute: "Absolute import '{{spec}}' is not allowed.",
      coreNode:
        "core may not import Node module '{{spec}}': Node and Electron reach core only through ports (SPEC §3.2).",
      coreElectron: "core may not import '{{spec}}': Node and Electron reach core only through ports (SPEC §3.2).",
      corePackage: "core may not import '{{spec}}' (allowed: relative imports, {{allowed}}).",
      coreDynamic: 'core may not use a computed import or require.',
      forbidden: "packages/{{pkg}} may not import '{{spec}}' (SPEC §3.2: platform → core, engines → core).",
    },
    schema: [],
  },
  create(context) {
    const file = posix(context.filename);
    const m = packageOf(file);
    if (!m || isTestFile(file)) return {};
    const pkg = m[1];
    if (!['core', 'platform', 'engines'].includes(pkg)) return {};
    const pkgRoot = file.slice(0, m.index) + `/packages/${pkg}/`;
    const banned = {
      core: [],
      platform: ['@fluister/engines', '@fluister/desktop'],
      engines: ['@fluister/platform', '@fluister/desktop'],
    }[pkg];
    return moduleVisitors((node, spec, computed) => {
      if (computed) {
        if (pkg === 'core') context.report({ node, messageId: 'coreDynamic' });
        return;
      }
      if (spec === null) return;
      const data = { spec, pkg, allowed: CORE_ALLOWED_PACKAGES.join(', ') };
      if (spec.startsWith('.')) {
        const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
        if (!resolved.startsWith(pkgRoot)) context.report({ node, messageId: 'leaves', data });
        return;
      }
      if (spec.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(spec)) {
        context.report({ node, messageId: 'absolute', data });
        return;
      }
      if (pkg === 'core') {
        if (isBuiltin(spec)) context.report({ node, messageId: 'coreNode', data });
        else if (matches(spec, 'electron')) context.report({ node, messageId: 'coreElectron', data });
        else if (!CORE_ALLOWED_PACKAGES.some((a) => matches(spec, a)))
          context.report({ node, messageId: 'corePackage', data });
        return;
      }
      if (banned.some((b) => matches(spec, b))) context.report({ node, messageId: 'forbidden', data });
    });
  },
};

/** SPEC §2.4: in packages/, only these two files may use the network. Tests are exempt (they are network-blocked). */
export const NETWORK_ALLOWED_FILES = [
  'packages/desktop/src/main/adapters/http.ts',
  'packages/engines/src/whisper/server-client.ts',
];
const NETWORK_MODULES = ['http', 'https', 'net', 'http2', 'tls', 'dgram', 'undici'];
const NETWORK_GLOBALS = new Set(['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']);
// The same APIs reached as a property of a global object (sendBeacon exists only that way).
const GLOBAL_OBJECTS = new Set(['globalThis', 'window', 'self', 'navigator']);
const NETWORK_MEMBERS = new Set([...NETWORK_GLOBALS, 'sendBeacon']);

/** True for `session.….x` chains, e.g. session.defaultSession or session.fromPartition('p') (Electron). */
function goesThroughSession(node) {
  if (node.type === 'Identifier') return node.name === 'session';
  if (node.type === 'CallExpression') return goesThroughSession(node.callee);
  if (node.type !== 'MemberExpression') return false;
  return (!node.computed && node.property.name === 'session') || goesThroughSession(node.object);
}

const noNetworkImports = {
  meta: {
    type: 'problem',
    docs: { description: 'Only the HTTP adapter and the whisper server client may use the network (SPEC §2.4)' },
    messages: {
      module: "'{{spec}}' may only be imported in {{allowed}} (SPEC §2.4).",
      electronNet: "Electron 'net' may only be used in {{allowed}} (SPEC §2.4).",
      global: "'{{name}}' may only be used in {{allowed}} (SPEC §2.4).",
    },
    schema: [],
  },
  create(context) {
    const file = posix(context.filename);
    if (!/\/packages\//.test(file) || isTestFile(file)) return {};
    if (NETWORK_ALLOWED_FILES.some((f) => file.endsWith(`/${f}`))) return {};
    const data = { allowed: NETWORK_ALLOWED_FILES.join(' and ') };
    const electronNames = new Set();
    const isElectronRequire = (n) =>
      n?.type === 'CallExpression' &&
      n.callee.type === 'Identifier' &&
      n.callee.name === 'require' &&
      n.arguments[0]?.type === 'Literal' &&
      n.arguments[0].value === 'electron';
    const isElectronImport = (n) =>
      n?.type === 'AwaitExpression' && n.argument.type === 'ImportExpression' && n.argument.source.value === 'electron';
    /** An expression whose value is the whole electron module. */
    const isElectronModule = (n) =>
      (n?.type === 'Identifier' && electronNames.has(n.name)) || isElectronRequire(n) || isElectronImport(n);
    const modules = moduleVisitors((node, spec) => {
      if (spec === null) return;
      const base = spec.replace(/^node:/, '').split('/')[0];
      if (NETWORK_MODULES.includes(base)) context.report({ node, messageId: 'module', data: { ...data, spec } });
    });
    return {
      ...modules,
      ImportDeclaration(node) {
        modules.ImportDeclaration(node);
        if (node.source.value !== 'electron') return;
        for (const s of node.specifiers) {
          if (s.type === 'ImportSpecifier' && (s.imported.name ?? s.imported.value) === 'net') {
            context.report({ node: s, messageId: 'electronNet', data });
          } else if (s.type !== 'ImportSpecifier') electronNames.add(s.local.name);
        }
      },
      ExportNamedDeclaration(node) {
        modules.ExportNamedDeclaration(node);
        if (node.source?.value !== 'electron') return;
        for (const s of node.specifiers) {
          if ((s.local.name ?? s.local.value) === 'net') context.report({ node: s, messageId: 'electronNet', data });
        }
      },
      VariableDeclarator(node) {
        if (!isElectronModule(node.init)) return;
        if (node.id.type === 'Identifier') electronNames.add(node.id.name);
        if (node.id.type === 'ObjectPattern') {
          for (const p of node.id.properties) {
            if (p.type === 'Property' && p.key.type === 'Identifier' && p.key.name === 'net') {
              context.report({ node: p, messageId: 'electronNet', data });
            }
          }
        }
      },
      MemberExpression(node) {
        if (node.computed || node.property.type !== 'Identifier') return;
        const o = node.object;
        const name = node.property.name;
        if (name === 'net' && isElectronModule(o)) {
          context.report({ node, messageId: 'electronNet', data });
        } else if (o.type === 'Identifier' && GLOBAL_OBJECTS.has(o.name) && NETWORK_MEMBERS.has(name)) {
          context.report({ node, messageId: 'global', data: { ...data, name: `${o.name}.${name}` } });
        } else if (name === 'fetch' && goesThroughSession(o)) {
          context.report({ node, messageId: 'global', data: { ...data, name: 'session.fetch' } });
        }
      },
      'Program:exit'(program) {
        // Configured globals (globals.browser/node) are declared variables of the global scope, so their references
        // resolve there; undeclared ones stay in `through`. Check both.
        const scope = context.sourceCode.getScope(program);
        const refs = [...scope.through];
        for (const name of NETWORK_GLOBALS) refs.push(...(scope.set.get(name)?.references ?? []));
        const seen = new Set();
        for (const ref of refs) {
          const id = ref.identifier;
          if (!NETWORK_GLOBALS.has(id.name) || seen.has(id)) continue;
          seen.add(id);
          context.report({ node: id, messageId: 'global', data: { ...data, name: id.name } });
        }
      },
    };
  },
};

/** SPEC §2.8: crashReporter is never started. Banned in every file. */
const noCrashReporter = {
  meta: {
    type: 'problem',
    docs: { description: 'crashReporter is never used (SPEC §2.8)' },
    messages: { banned: 'crashReporter is never started (SPEC §2.8).' },
    schema: [],
  },
  create(context) {
    // `import { crashReporter }` has two Identifier nodes at one place; report each place once.
    const seen = new Set();
    const report = (node) => {
      if (seen.has(node.range[0])) return;
      seen.add(node.range[0]);
      context.report({ node, messageId: 'banned' });
    };
    return {
      Identifier(node) {
        if (node.name === 'crashReporter') report(node);
      },
      Literal(node) {
        if (node.value === 'crashReporter') report(node);
      },
    };
  },
};

/** SPEC §5.1: colours come from desktop/src/ui/tokens.ts; hex colours anywhere else are rejected. */
export const TOKENS_FILE = 'packages/desktop/src/ui/tokens.ts';
const HEX = /(^|[^&\w])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])/;
const noHexColours = {
  meta: {
    type: 'problem',
    docs: { description: 'Hex colours only in ui/tokens.ts (SPEC §5.1)' },
    messages: { hex: 'Hex colour outside {{tokens}}: use a token (SPEC §5.1).' },
    schema: [],
  },
  create(context) {
    const file = posix(context.filename);
    if (!/\/packages\//.test(file) || file.endsWith(`/${TOKENS_FILE}`)) return {};
    const data = { tokens: TOKENS_FILE };
    return {
      Literal(node) {
        if (typeof node.value === 'string' && HEX.test(node.value)) context.report({ node, messageId: 'hex', data });
      },
      TemplateElement(node) {
        if (HEX.test(node.value.raw)) context.report({ node, messageId: 'hex', data });
      },
      JSXText(node) {
        if (HEX.test(node.value)) context.report({ node, messageId: 'hex', data });
      },
    };
  },
};

/** SPEC §5.7: all user-facing text lives in core/src/strings; no string literals in JSX. */
const USER_FACING_ATTRIBUTES = new Set([
  'aria-label',
  'aria-description',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'alt',
  'title',
  'placeholder',
  'label',
  'content',
  'description',
  'hint',
  'header',
]);
const HAS_LETTER = /\p{L}/u;
const noJsxStringLiterals = {
  meta: {
    type: 'problem',
    docs: { description: 'No string literals in JSX: text comes from core/src/strings (SPEC §5.7)' },
    messages: { literal: 'User-facing text in JSX must come from core/src/strings (SPEC §5.7).' },
    schema: [],
  },
  create(context) {
    const textOf = (e) => {
      if (!e) return null;
      if (e.type === 'Literal' && typeof e.value === 'string') return e.value;
      if (e.type === 'TemplateLiteral') return e.quasis.map((q) => q.value.cooked ?? '').join('');
      // The text that can end up on screen: either branch of a ternary, the right side of &&, || and ??.
      if (e.type === 'LogicalExpression') return textOf(e.right);
      if (e.type === 'ConditionalExpression') {
        const branches = [textOf(e.consequent), textOf(e.alternate)].filter((t) => t !== null);
        return branches.length > 0 ? branches.join(' ') : null;
      }
      return null;
    };
    const report = (node) => context.report({ node, messageId: 'literal' });
    return {
      JSXText(node) {
        if (HAS_LETTER.test(node.value)) report(node);
      },
      JSXExpressionContainer(node) {
        if (node.parent.type === 'JSXAttribute') return;
        const t = textOf(node.expression);
        if (t !== null && HAS_LETTER.test(t)) report(node);
      },
      JSXAttribute(node) {
        const name =
          node.name.type === 'JSXIdentifier' ? node.name.name : `${node.name.namespace.name}:${node.name.name.name}`;
        if (!USER_FACING_ATTRIBUTES.has(name) || !node.value) return;
        const t = node.value.type === 'JSXExpressionContainer' ? textOf(node.value.expression) : textOf(node.value);
        if (t !== null && HAS_LETTER.test(t)) report(node);
      },
    };
  },
};

/** SPEC §8.2: lint fails on .only everywhere and on .skip outside test:local (*.local.test.ts). */
const TEST_ROOTS = new Set(['describe', 'it', 'test', 'suite', 'bench', 'context']);
const SKIPS = new Set(['skip', 'skipIf', 'runIf', 'todo', 'fixme']);
const noFocusedTests = {
  meta: {
    type: 'problem',
    docs: { description: 'No .only anywhere; no .skip outside test:local (SPEC §8.2)' },
    messages: {
      only: "'.only' is not allowed: it silently disables every other test (SPEC §8.2).",
      skip: "'.{{name}}' is allowed only in *.local.test.ts; report ENVIRONMENT-SKIPPED through ctx.skip() instead (SPEC §8.2).",
      focused: "'{{name}}' focuses or skips tests and is not allowed (SPEC §8.2).",
    },
    schema: [],
  },
  create(context) {
    const local = isLocalTestFile(posix(context.filename));
    return {
      CallExpression(node) {
        let callee = node.callee;
        if (callee.type === 'Identifier' && /^[fx](describe|it|test)$/.test(callee.name)) {
          context.report({ node: callee, messageId: 'focused', data: { name: callee.name } });
          return;
        }
        // Walk a chain like test.describe.only / it.skipIf / describe.only.each down to its root.
        // (In it.skipIf(cond)(…) and describe.only.each([…])(…) the inner call is visited on its own.)
        const props = [];
        while (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') {
          props.unshift(callee.property.name);
          callee = callee.object;
        }
        if (callee.type !== 'Identifier' || !TEST_ROOTS.has(callee.name) || props.length === 0) return;
        if (props.includes('only')) context.report({ node, messageId: 'only' });
        const skip = props.find((p) => SKIPS.has(p));
        if (skip && !local) context.report({ node, messageId: 'skip', data: { name: skip } });
      },
    };
  },
};

export default {
  meta: { name: 'eslint-plugin-fluister' },
  rules: {
    'import-boundaries': importBoundaries,
    'no-network-imports': noNetworkImports,
    'no-crash-reporter': noCrashReporter,
    'no-hex-colours': noHexColours,
    'no-jsx-string-literals': noJsxStringLiterals,
    'no-focused-tests': noFocusedTests,
  },
};
