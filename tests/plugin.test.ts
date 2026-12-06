import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from 'obsidian-test-mocks/obsidian';
import FlattenTablePlugin from '../src/main';
import { FREE_MAX_SOURCES, PRO_UI, SPONSORS, bindPro, isPro, onProChange, resetPro } from '../src/pro';
import { DEFAULT_SETTINGS, normalizeSettings } from '../src/settings';
import manifest from '../manifest.json';

afterEach(() => resetPro());

/** A stand-in for the SponsorsManager: only isPro and onChange, which the facade uses. */
function fakeManager(start: boolean) {
	let pro = start;
	const fns = new Set<() => void>();
	return {
		isPro: () => pro,
		onChange: (fn: () => void) => {
			fns.add(fn);
			return () => fns.delete(fn);
		},
		set(v: boolean) {
			pro = v;
			for (const fn of fns) fn();
		},
		listeners: () => fns.size,
	};
}

describe('settings', () => {
	it('loads with default settings against an in-memory vault', async () => {
		const app = App.createConfigured__({ files: { 'notes/a.md': '# Hello world' } });
		const plugin = new FlattenTablePlugin(app as never, manifest as never);
		await plugin.loadSettings();
		expect(plugin.settings).toEqual(DEFAULT_SETTINGS);
		expect(isPro()).toBe(false);
	});

	it('repairs bad saved settings and clamps the delay', () => {
		expect(normalizeSettings({ debounceMs: 'x' as never })).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
		expect(normalizeSettings({ debounceMs: 5 }).debounceMs).toBe(100);
		expect(normalizeSettings({ debounceMs: 99999 }).debounceMs).toBe(2000);
		expect(normalizeSettings({ debounceMs: 450.4 }).debounceMs).toBe(450);
	});
});

describe('pro facade', () => {
	it('is off with no manager', () => {
		expect(isPro()).toBe(false);
	});

	it('follows the GitHub Sponsors manager and tells listeners on each change', () => {
		const m = fakeManager(false);
		bindPro(m as never);
		const cb = vi.fn();
		const off = onProChange(cb);
		m.set(true);
		expect(isPro()).toBe(true);
		expect(cb).toHaveBeenCalledTimes(1);
		off();
		m.set(false);
		expect(cb).toHaveBeenCalledTimes(1);
		expect(isPro()).toBe(false);
	});

	it('reset unbinds the manager', () => {
		const m = fakeManager(true);
		bindPro(m as never);
		expect(m.listeners()).toBe(1);
		resetPro();
		expect(m.listeners()).toBe(0);
		expect(isPro()).toBe(false);
	});

	it('the free note limit is 50 and the sponsor terms match product.yaml', () => {
		expect(FREE_MAX_SOURCES).toBe(50);
		expect(SPONSORS).toMatchObject({ clientId: 'Ov23lic5UPGPZqhBlBGg', sponsorLogin: 'theluckystrike', minMonthlyUsd: 5, oneTimeUsd: 15, scope: 'read:user' });
		expect(PRO_UI.priceText).toBe('Sponsor $29 once or $9 a month. When you have paid $29 in total, Pro stays on.');
	});
});

describe('timeStamp', () => {
	it('formats local time as YYYY-MM-DD HHmm with zero padding', async () => {
		const { timeStamp } = await import('../src/main');
		expect(timeStamp(new Date(2026, 0, 5, 7, 3))).toBe('2026-01-05 0703');
		expect(timeStamp(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31 2359');
	});

	it('falls back to current date for invalid Date inputs', async () => {
		const { timeStamp } = await import('../src/main');
		expect(timeStamp(new Date('invalid'))).toMatch(/^\d{4}-\d{2}-\d{2} \d{4}$/);
	});

	it('clears plugin references cleanly on onunload', () => {
		const app = App.createConfigured__({ files: {} });
		const plugin = new FlattenTablePlugin(app as never, manifest as never);
		const m = fakeManager(true);
		bindPro(m as never);
		plugin.pro = m as never;
		plugin.views.add({} as never);
		plugin.onunload();
		expect(plugin.pro).toBeNull();
		expect(plugin.views.size).toBe(0);
		expect(isPro()).toBe(false);
	});

	it('renders accessible live count status, scoped column headers, and disabled export buttons when empty', async () => {
		const { FlattenView } = await import('../src/view');
		const app = App.createConfigured__({ files: {} });
		const plugin = new FlattenTablePlugin(app as never, manifest as never);
		bindPro(fakeManager(true) as never);
		const container = document.createElement('div');
		const view = new FlattenView({ app } as never, container, plugin);
		const draw = (view as unknown as { draw(r: unknown, opts: unknown): void }).draw.bind(view);
		draw(
			{ rows: [], columns: ['role'], sources: 0, skippedSources: 0 },
			{ property: 'roles', columns: [], keepEmpty: false, showSource: true, showIndex: false, sort: [], groupBy: '', filter: null, maxSources: 0 },
		);
		const countEl = container.querySelector('.flatten-table-count');
		expect(countEl?.getAttribute('role')).toBe('status');
		expect(countEl?.getAttribute('aria-live')).toBe('polite');
		const exportBtns = Array.from(container.querySelectorAll<HTMLButtonElement>('.flatten-table-export'));
		expect(exportBtns).toHaveLength(2);
		expect(exportBtns.every((b) => b.disabled && b.getAttribute('type') === 'button')).toBe(true);

		draw(
			{ rows: [{ source: 'a.md', index: 1, cells: ['Lead'] }], columns: ['role'], sources: 1, skippedSources: 0 },
			{ property: 'roles', columns: [], keepEmpty: false, showSource: true, showIndex: false, sort: [{ column: 'role', dir: 'asc' }], groupBy: '', filter: null, maxSources: 0 },
		);
		const ths = Array.from(container.querySelectorAll('thead th'));
		expect(ths.every((th) => th.getAttribute('scope') === 'col')).toBe(true);
		expect(container.querySelector('.flatten-table-sort')?.getAttribute('aria-hidden')).toBe('true');
		expect(Array.from(container.querySelectorAll<HTMLButtonElement>('.flatten-table-export')).every((b) => !b.disabled)).toBe(true);
	});
});

describe('clear sort', () => {
	it('omits the Clear sort button when no sort rules are active and shows it with count when active', async () => {
		const { FlattenView } = await import('../src/view');
		const app = App.createConfigured__({ files: {} });
		const plugin = new FlattenTablePlugin(app as never, manifest as never);
		const container = document.createElement('div');
		const view = new FlattenView({ app } as never, container, plugin);
		let savedSort: unknown = [];
		(view as unknown as { config: { get(k: string): unknown; set(k: string, v: unknown): void } }).config = {
			get: (k: string) => (k === 'flattenSort' ? savedSort : undefined),
			set: (k: string, v: unknown) => {
				if (k === 'flattenSort') savedSort = v;
			},
		};
		const scheduleSpy = vi.spyOn(view, 'schedule').mockImplementation(() => {});
		const draw = (view as unknown as { draw(r: unknown, opts: unknown): void }).draw.bind(view);

		draw(
			{ rows: [{ source: 'a.md', index: 1, cells: ['Lead'] }], columns: ['role'], sources: 1, skippedSources: 0 },
			{ property: 'roles', columns: [], keepEmpty: false, showSource: true, showIndex: false, sort: [], groupBy: '', filter: null, maxSources: 50 },
		);
		expect(container.querySelector('.flatten-table-clear-sort')).toBeNull();
		expect(view.hasActiveSort()).toBe(false);
		expect(view.clearSort()).toBe(false);

		savedSort = [
			{ column: 'role', dir: 'asc' },
			{ column: 'Source', dir: 'desc' },
		];
		draw(
			{ rows: [{ source: 'a.md', index: 1, cells: ['Lead'] }], columns: ['role'], sources: 1, skippedSources: 0 },
			{ property: 'roles', columns: [], keepEmpty: false, showSource: true, showIndex: false, sort: savedSort, groupBy: '', filter: null, maxSources: 50 },
		);
		const clearBtn = container.querySelector<HTMLButtonElement>('.flatten-table-clear-sort');
		expect(clearBtn).not.toBeNull();
		expect(clearBtn?.textContent).toBe('Clear sort (2)');
		expect(clearBtn?.getAttribute('type')).toBe('button');
		expect(clearBtn?.getAttribute('aria-label')).toBe('Clear 2 sort rules for roles');
		expect(view.hasActiveSort()).toBe(true);

		clearBtn?.click();
		expect(savedSort).toEqual([]);
		expect(view.hasActiveSort()).toBe(false);
		expect(scheduleSpy).toHaveBeenCalledWith(0);
	});

	it('clears a single sort rule with singular label', async () => {
		const { FlattenView } = await import('../src/view');
		const app = App.createConfigured__({ files: {} });
		const plugin = new FlattenTablePlugin(app as never, manifest as never);
		const container = document.createElement('div');
		const view = new FlattenView({ app } as never, container, plugin);
		let savedSort: unknown = [{ column: 'role', dir: 'asc' }];
		(view as unknown as { config: { get(k: string): unknown; set(k: string, v: unknown): void } }).config = {
			get: (k: string) => (k === 'flattenSort' ? savedSort : undefined),
			set: (k: string, v: unknown) => {
				if (k === 'flattenSort') savedSort = v;
			},
		};
		vi.spyOn(view, 'schedule').mockImplementation(() => {});
		const draw = (view as unknown as { draw(r: unknown, opts: unknown): void }).draw.bind(view);

		draw(
			{ rows: [{ source: 'a.md', index: 1, cells: ['Lead'] }], columns: ['role'], sources: 1, skippedSources: 0 },
			{ property: 'roles', columns: [], keepEmpty: false, showSource: true, showIndex: false, sort: savedSort, groupBy: '', filter: null, maxSources: 50 },
		);
		const clearBtn = container.querySelector<HTMLButtonElement>('.flatten-table-clear-sort');
		expect(clearBtn?.textContent).toBe('Clear sort');
		expect(clearBtn?.getAttribute('aria-label')).toBe('Clear sort rule for roles');
		expect(view.clearSort()).toBe(true);
		expect(savedSort).toEqual([]);
	});

	it('registers clear-sort command that activates only when targetView has active sort rules', async () => {
		const { FlattenView } = await import('../src/view');
		const app = App.createConfigured__({ files: {} });
		const plugin = new FlattenTablePlugin(app as never, manifest as never);
		const commands: Array<{ id: string; checkCallback?: (checking: boolean) => boolean }> = [];
		vi.spyOn(plugin, 'addCommand').mockImplementation((cmd) => {
			commands.push(cmd as { id: string; checkCallback?: (checking: boolean) => boolean });
			return cmd;
		});
		await plugin.onload();
		const clearCmd = commands.find((c) => c.id === 'clear-sort');
		expect(clearCmd).toBeDefined();
		expect(clearCmd?.checkCallback?.(true)).toBe(false);

		const container = document.createElement('div');
		const view = new FlattenView({ app } as never, container, plugin);
		let savedSort: unknown = [{ column: 'role', dir: 'asc' }];
		(view as unknown as { config: { get(k: string): unknown; set(k: string, v: unknown): void } }).config = {
			get: (k: string) => (k === 'flattenSort' ? savedSort : undefined),
			set: (k: string, v: unknown) => {
				if (k === 'flattenSort') savedSort = v;
			},
		};
		vi.spyOn(view, 'schedule').mockImplementation(() => {});
		view.last = { valueColumn: 'role', columns: ['role'], rows: [], sources: 0, skippedSources: 0, emptyNotes: 0, groups: null };
		plugin.views.add(view);

		expect(clearCmd?.checkCallback?.(true)).toBe(true);
		expect(clearCmd?.checkCallback?.(false)).toBe(true);
		expect(savedSort).toEqual([]);
		expect(clearCmd?.checkCallback?.(true)).toBe(false);
		plugin.onunload();
	});
});
