// Copyright The Dagu Authors
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  ErrorCode,
  SyncConfigResponseSource,
  SyncItemKind,
  SyncStatus,
  SyncSummary,
} from '@/api/v1/schema';
import { AppBarContext } from '@/contexts/AppBarContext';
import {
  NamespaceContext,
  type NamespaceContextValue,
} from '@/contexts/NamespaceContext';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@/test/userEvent';
import { MemoryRouter } from 'react-router-dom';
import { STATUS_POLL_MS } from '../sync-status';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  canWrite: true,
  isAdmin: false,
  // The top folder of the DAG directory.
  files: { entries: [] as unknown[] },
  // The text of an open file.
  content: { content: 'echo one\n', hash: 'one', size: 9 },
  mutate: vi.fn(),
  mutateConfig: vi.fn(),
  mutateStatus: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  showError: vi.fn(),
  showToast: vi.fn(),
  useQuery: vi.fn(),
}));

vi.mock('@/hooks/api', () => ({
  useClient: () => ({ GET: vi.fn(), POST: mocks.post, PUT: mocks.put }),
  useQuery: mocks.useQuery,
}));

vi.mock('@/contexts/AuthContext', () => ({
  useCanWrite: () => mocks.canWrite,
  useCanWriteGitSync: () => mocks.canWrite,
  useIsAdmin: () => mocks.isAdmin,
}));

vi.mock('@/contexts/UserPreference', () => ({
  useUserPreferences: () => ({ preferences: { theme: 'light' } }),
  useResolvedTheme: () => 'light',
}));

vi.mock('@/components/ui/error-modal', () => ({
  useErrorModal: () => ({ showError: mocks.showError }),
}));

vi.mock('@/components/ui/simple-toast', () => ({
  useSimpleToast: () => ({ showToast: mocks.showToast }),
}));

vi.mock('swr', async (importOriginal) => ({
  ...(await importOriginal<typeof import('swr')>()),
  useSWRConfig: () => ({ mutate: mocks.mutate }),
}));

// Monaco does not run in jsdom; a text area takes its place.
vi.mock('@/features/files/FileTextEditor', () => ({
  default: ({
    value,
    label,
    onChange,
  }: {
    value: string;
    label: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

import FilesPage from '..';
import { SyncSettingsDialog } from '../SyncSettingsDialog';

const itemID = 'scripts/a,b.sh';

// A node that lists no namespaces for the user.
const NO_NAMESPACES: NamespaceContextValue = {
  namespaces: [],
  loaded: true,
  error: null,
  namespace: '',
  selectNamespace: vi.fn(),
  refresh: vi.fn(),
};

const WEATHER: NamespaceContextValue = {
  ...NO_NAMESPACES,
  namespaces: [
    { name: 'default', displayName: 'Default' },
    { name: 'weather', displayName: 'Weather' },
  ] as NamespaceContextValue['namespaces'],
  namespace: 'weather',
};

function page(search = '?type=file', namespaces = NO_NAMESPACES) {
  return (
    <MemoryRouter initialEntries={[`/${search}`]}>
      <NamespaceContext.Provider value={namespaces}>
        <AppBarContext.Provider
          value={{ selectedRemoteNode: 'local', setTitle: vi.fn() } as never}
        >
          <FilesPage />
        </AppBarContext.Provider>
      </NamespaceContext.Provider>
    </MemoryRouter>
  );
}

function renderPage(search?: string, namespaces?: NamespaceContextValue) {
  return render(page(search, namespaces));
}

// A window of a laptop, or narrower once the returned function says so.
function stubWide(): (wide: boolean) => void {
  let matches = true;
  const listeners = new Set<() => void>();
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    get matches() {
      return matches;
    },
    addEventListener: (_: string, listener: () => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) =>
      listeners.delete(listener),
  }));
  return (wide) => {
    matches = wide;
    act(() => listeners.forEach((listener) => listener()));
  };
}

type Item = { itemId: string; status: SyncStatus };

// A status read that changes the items.
function readStatus(change: (items: Item[]) => Item[]) {
  const status = mocks.useQuery('/sync/status');
  status.data = { ...status.data, items: change(status.data.items) };
}

// The settings of a namespace that never saved any, as the server returns
// them: the auth type is empty. With source config, git_sync in
// config.yaml sets them and turns the sync off.
// withoutSync serves git sync turned off, with settings from source, or
// with none named, as a remote node older than source answers, when null.
function withoutSync(
  source: SyncConfigResponseSource | null = SyncConfigResponseSource.settings
) {
  mocks.useQuery.mockImplementation((path: string) =>
    path === '/sync/status'
      ? { data: { enabled: false }, mutate: mocks.mutateStatus }
      : path === '/files'
        ? { data: mocks.files, mutate: vi.fn() }
        : {
            data: {
              enabled: false,
              branch: '',
              auth: { type: '' },
              ...(source && { source }),
            },
            mutate: mocks.mutateConfig,
          }
  );
}

// withBaseConfig adds a synced base config, whose content reads as diff.
function withBaseConfig(diff: { data?: unknown; error?: unknown }) {
  const status = mocks.useQuery('/sync/status');
  const config = mocks.useQuery('/sync/config');
  status.data.items.push({
    itemId: 'base',
    filePath: 'base.yaml',
    displayName: 'base.yaml',
    status: SyncStatus.synced,
    kind: SyncItemKind.base_config,
  });
  mocks.useQuery.mockImplementation((path: string) => {
    if (path === '/sync/status') return status;
    if (path === '/sync/items/{itemId}/diff') {
      return { ...diff, mutate: vi.fn() };
    }
    if (path === '/files') return { data: mocks.files, mutate: vi.fn() };
    return config;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.canWrite = true;
  mocks.isAdmin = false;
  mocks.post.mockResolvedValue({ data: { synced: [itemID] } });
  const statusQuery = {
    data: {
      enabled: true,
      repository: 'repo',
      branch: 'main',
      summary: SyncSummary.pending,
      items: [
        {
          itemId: itemID,
          filePath: itemID,
          displayName: itemID,
          status: SyncStatus.modified,
          kind: SyncItemKind.file,
        },
        {
          itemId: 'calendars/jp',
          filePath: 'calendars/jp.yaml',
          displayName: 'calendars/jp.yaml',
          status: SyncStatus.synced,
          kind: SyncItemKind.calendar,
        },
      ],
      counts: {
        synced: 0,
        modified: 1,
        untracked: 0,
        conflict: 0,
        missing: 0,
      },
    },
    mutate: mocks.mutateStatus,
  };
  const configQuery = {
    data: {
      enabled: true,
      repository: 'repo',
      branch: 'main',
      pushEnabled: true,
    },
    mutate: mocks.mutateConfig,
  };
  mocks.files = { entries: [] };
  mocks.useQuery.mockImplementation((path: string) =>
    path === '/sync/status'
      ? statusQuery
      : path === '/files'
        ? { data: mocks.files, mutate: vi.fn() }
        : path === '/files/content'
          ? { data: mocks.content, mutate: vi.fn() }
          : configQuery
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FilesPage', () => {
  it('opens the settings from the header', async () => {
    mocks.isAdmin = true;
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Git sync settings' }));

    expect(
      screen.getByRole('dialog', { name: 'Git sync settings' })
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Test connection' })
    ).toBeEnabled();
  });

  it('keeps the settings from users who are not admins', () => {
    renderPage();

    expect(
      screen.queryByRole('button', { name: 'Git sync settings' })
    ).not.toBeInTheDocument();
  });

  it('names the DAGs that a pull suspended', async () => {
    mocks.post.mockResolvedValue({
      data: { synced: ['nightly'], deleted: ['etl'], suspended: ['nightly'] },
    });
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Pull' }));

    await waitFor(() =>
      expect(mocks.showToast).toHaveBeenCalledWith(
        'Suspended, as renames of a suspended DAG: nightly',
        { variant: 'info' }
      )
    );
  });

  it('names what a pull could not give to renamed DAGs', async () => {
    mocks.post.mockResolvedValue({
      data: {
        synced: ['nightly'],
        deleted: ['etl'],
        notSuspended: ['team/report'],
        leftWebhooks: [{ from: 'etl', to: 'nightly' }],
      },
    });
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Pull' }));

    await waitFor(() =>
      expect(mocks.showToast).toHaveBeenCalledWith(
        'Webhooks still point to the old names of renamed DAGs: etl → nightly. Create new ones and give senders their URLs.',
        expect.objectContaining({ variant: 'info' })
      )
    );
    expect(mocks.showToast).toHaveBeenCalledWith(
      'Not suspended, since another DAG has the new name of a suspended DAG: team/report',
      expect.objectContaining({ variant: 'info' })
    );
  });

  it('lists calendars under their own filter', () => {
    renderPage('?type=calendar');

    expect(
      screen.getByRole('combobox', { name: 'File type' })
    ).toHaveTextContent('Calendars');
    expect(
      screen.getByRole('checkbox', { name: 'Select calendars/jp' })
    ).toBeVisible();
    expect(
      screen.queryByRole('checkbox', { name: `Select ${itemID}` })
    ).not.toBeInTheDocument();
  });

  // Without matchMedia the page lays out for a narrow window, where the
  // file a link names opens in a dialog.
  it('opens the file a link names', () => {
    renderPage(`?item=${encodeURIComponent(itemID)}`);

    expect(screen.getByRole('dialog', { name: itemID })).toBeVisible();
  });

  it('says that the reader may not see the base config', () => {
    mocks.canWrite = false;
    withBaseConfig({
      error: { code: ErrorCode.forbidden, message: 'Insufficient permissions' },
    });
    renderPage('?item=base');

    expect(
      screen.getByText('You do not have permission to read the base config.')
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Try again' })
    ).not.toBeInTheDocument();
  });

  it('offers no other name for the base config', async () => {
    withBaseConfig({});
    const user = userEvent.setup();
    renderPage('?item=base');

    await user.click(screen.getByRole('button', { name: 'More actions' }));

    expect(
      screen.getByRole('menuitem', { name: 'Delete from the repository' })
    ).toBeVisible();
    expect(
      screen.queryByRole('menuitem', { name: 'Move or rename' })
    ).not.toBeInTheDocument();
  });

  // Replacing the repository's version is agreed to when the dialog opens,
  // not read from a status that a refresh changes while it is open.
  it('never forces a publish whose conflict appears later', async () => {
    const user = userEvent.setup();
    renderPage(`?item=${encodeURIComponent(itemID)}`);

    await user.click(screen.getByRole('button', { name: 'Publish' }));
    mocks.useQuery('/sync/status').data.items[0].status = SyncStatus.conflict;
    await user.type(
      screen.getByRole('textbox', { name: 'Commit message' }),
      'Tweak{Enter}'
    );

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/sync/items/{itemId}/publish', {
        params: { path: { itemId: itemID }, query: { remoteNode: 'local' } },
        body: { message: 'Tweak', force: false },
      })
    );
  });

  // A file deleted here that the repository changed since stays missing on
  // the server, which refuses its delete without force.
  it('forces the delete of a deletion in conflict', async () => {
    const user = userEvent.setup();
    Object.assign(mocks.useQuery('/sync/status').data.items[0], {
      status: SyncStatus.missing,
      previousStatus: SyncStatus.conflict,
    });
    renderPage(`?item=${encodeURIComponent(itemID)}`);

    expect(
      screen.queryByRole('button', { name: 'Publish mine' })
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Delete from the repository' })
    );
    await user.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/sync/items/{itemId}/delete', {
        params: { path: { itemId: itemID }, query: { remoteNode: 'local' } },
        body: { message: `Delete ${itemID}`, force: true },
      })
    );
  });

  // A pull keeps a file deleted here deleted, so a discard brings it back.
  it('restores a missing file from the repository', async () => {
    const user = userEvent.setup();
    mocks.useQuery('/sync/status').data.items[0].status = SyncStatus.missing;
    renderPage(`?item=${encodeURIComponent(itemID)}`);

    await user.click(
      screen.getByRole('button', { name: 'Use the repository version' })
    );
    await user.click(screen.getByRole('button', { name: 'Discard' }));

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/sync/items/{itemId}/discard', {
        params: { path: { itemId: itemID }, query: { remoteNode: 'local' } },
      })
    );
  });

  it('batch publishes comma-containing item IDs unchanged', async () => {
    const user = userEvent.setup();
    renderPage();

    const checkbox = screen.getByRole('checkbox', {
      name: `Select ${itemID}`,
    });
    await waitFor(() => expect(checkbox).toBeChecked());

    await user.click(
      screen.getByRole('button', { name: /^Publish 1 file to main/ })
    );

    await waitFor(() =>
      expect(mocks.post).toHaveBeenCalledWith('/sync/publish-all', {
        params: { query: { remoteNode: 'local' } },
        body: { message: `Update ${itemID}`, itemIds: [itemID] },
      })
    );
  });

  it('shows only every file while Git sync is off', () => {
    withoutSync();
    mocks.files = {
      entries: [
        { name: 'scripts', type: 'dir', ignored: false },
        { name: 'etl.yaml', type: 'file', size: 9, ignored: false, dag: 'etl' },
        { name: 'out.csv', type: 'file', size: 3, ignored: true },
      ],
    };
    renderPage('', WEATHER);

    const tree = screen.getByRole('tree', { name: 'Files' });
    expect(
      within(tree).getByRole('treeitem', { name: 'scripts' })
    ).toHaveAttribute('aria-expanded', 'false');
    expect(
      within(tree).getByRole('treeitem', { name: 'out.csv, Ignored' })
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add file' })).toBeVisible();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Publish/ })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Pull' })
    ).not.toBeInTheDocument();
  });

  it('stops reading the status once it says Git sync is off', () => {
    withoutSync();
    renderPage('', WEATHER);

    const [, , options] = mocks.useQuery.mock.calls.find(
      ([path]) => path === '/sync/status'
    )!;
    expect(options.refreshInterval({ enabled: false })).toBe(0);
    expect(options.refreshInterval({ enabled: true })).toBe(STATUS_POLL_MS);
    expect(options.refreshInterval(undefined)).toBe(STATUS_POLL_MS);
  });

  it('shows what else Git sync syncs under All', async () => {
    const user = userEvent.setup();
    mocks.files = {
      entries: [{ name: 'scripts', type: 'dir', ignored: false }],
    };
    renderPage('');

    expect(screen.getByRole('tab', { name: /^Changes/ })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await user.click(screen.getByRole('tab', { name: 'All' }));
    const tree = screen.getByRole('tree', { name: 'Files' });
    await user.click(within(tree).getByText('calendars'));

    expect(
      within(tree).getByRole('treeitem', { name: 'jp.yaml' })
    ).toBeVisible();
  });

  // Git sync takes every YAML file for a DAG; the listing knows better.
  it.each([
    ['scripts/config.yaml', undefined, true],
    ['etl.yaml', 'etl', false],
  ])('edits %s here unless Dagu loads it as a DAG', (filePath, dag, edited) => {
    const itemId = filePath.replace(/\.yaml$/, '');
    mocks.useQuery('/sync/status').data.items.push({
      itemId,
      filePath,
      displayName: filePath,
      status: SyncStatus.modified,
      kind: SyncItemKind.dag,
    });
    mocks.files = {
      entries: [
        {
          name: filePath.split('/').pop(),
          type: 'file',
          size: 9,
          ignored: false,
          dag,
        },
      ],
    };
    renderPage(`?item=${encodeURIComponent(itemId)}`);

    const panel = screen.getByRole('dialog', { name: itemId });
    expect(within(panel).queryByRole('button', { name: 'Edit' }) !== null).toBe(
      edited
    );
    const link = within(panel).queryByRole('link', { name: 'Open the DAG' });
    if (edited) expect(link).not.toBeInTheDocument();
    else expect(link).toHaveAttribute('href', '/dags/etl');
  });

  it.each([
    [
      'missing',
      (items: Item[]) =>
        items.map((item) =>
          item.itemId === itemID
            ? { ...item, status: SyncStatus.missing }
            : item
        ),
    ],
    [
      'gone from it',
      (items: Item[]) => items.filter((item) => item.itemId !== itemID),
    ],
  ])(
    'keeps an open editor when the status says its file is %s',
    async (_, change) => {
      const user = userEvent.setup();
      const search = `?tab=all&path=${encodeURIComponent(itemID)}`;
      const { rerender } = renderPage(search);
      await user.type(
        await screen.findByRole('textbox', { name: itemID }),
        'echo mine'
      );

      readStatus(change);
      rerender(page(search));

      expect(screen.getByRole('textbox', { name: itemID })).toHaveValue(
        'echo one\necho mine'
      );
    }
  );

  it('keeps the file that Changes shows when the status reorders', () => {
    const setWide = stubWide();
    const { rerender } = renderPage('');
    const shown = () =>
      within(screen.getByRole('region', { name: 'File' })).getByRole(
        'heading',
        { level: 2 }
      );
    expect(shown()).toHaveTextContent(itemID);

    // A conflict comes first in the list now.
    readStatus((items) => [
      ...items,
      {
        itemId: 'etl',
        filePath: 'etl.yaml',
        displayName: 'etl.yaml',
        status: SyncStatus.conflict,
        kind: SyncItemKind.dag,
      } as Item,
    ]);
    rerender(page(''));
    expect(shown()).toHaveTextContent(itemID);

    setWide(false);
    expect(screen.getByRole('dialog', { name: itemID })).toBeVisible();
  });

  it('asks about a draft when a new file opens, not before Add file', async () => {
    const user = userEvent.setup();
    stubWide();
    withoutSync();
    mocks.files = {
      entries: [
        { name: 'a.sh', type: 'file', size: 9, ignored: false },
        { name: 'b.sh', type: 'file', size: 9, ignored: false },
      ],
    };
    const withoutContent = mocks.useQuery.getMockImplementation()!;
    mocks.useQuery.mockImplementation((path: string) =>
      path === '/files/content'
        ? { data: mocks.content, mutate: vi.fn() }
        : withoutContent(path)
    );
    renderPage('?path=a.sh', WEATHER);
    await user.type(
      await screen.findByRole('textbox', { name: 'a.sh' }),
      'echo mine'
    );

    await user.click(screen.getByRole('button', { name: 'Add file' }));
    const adding = screen.getByRole('dialog', { name: 'Add file' });
    await user.click(within(adding).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByText('b.sh'));

    expect(
      await screen.findByRole('dialog', { name: 'Leave without saving?' })
    ).toBeVisible();
  });

  it.each([
    [
      'a pull',
      '',
      async (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole('button', { name: 'Pull' })),
    ],
    [
      'a discard',
      `?item=${encodeURIComponent(itemID)}`,
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(
          screen.getByRole('button', { name: 'Discard changes' })
        );
        await user.click(screen.getByRole('button', { name: 'Discard' }));
      },
    ],
  ])(
    'reads the open folders and file again after %s',
    async (_, search, run) => {
      const user = userEvent.setup();
      renderPage(search);

      await run(user);

      await waitFor(() => expect(mocks.mutate).toHaveBeenCalled());
      const [read] = mocks.mutate.mock.calls[0];
      expect(read(['', '/files', {}])).toBe(true);
      expect(read(['', '/files/content', {}])).toBe(true);
    }
  );

  it('reads no folder to show a supporting file under Changes', () => {
    renderPage(`?item=${encodeURIComponent(itemID)}`);

    expect(screen.getByRole('dialog', { name: itemID })).toBeVisible();
    expect(
      mocks.useQuery.mock.calls.filter(
        ([path, init]) => path === '/files' && init
      )
    ).toEqual([]);
  });

  it('adds no file where the files are read-only', async () => {
    const user = userEvent.setup();
    mocks.useQuery('/sync/config').data.pushEnabled = false;
    renderPage('');

    await user.click(screen.getByRole('tab', { name: 'All' }));

    expect(screen.getByRole('tree', { name: 'Files' })).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Add file' })
    ).not.toBeInTheDocument();
  });

  it('lets admins set up the git sync of a namespace without one', async () => {
    mocks.isAdmin = true;
    withoutSync();
    const user = userEvent.setup();
    renderPage('', WEATHER);

    expect(screen.getByText('Git sync is off for Weather')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Set up Git sync' }));

    expect(
      screen.getByRole('dialog', { name: 'Set up Git sync' })
    ).toBeVisible();
    expect(screen.getByLabelText('Repository URL')).toHaveValue('');

    await user.type(
      screen.getByLabelText('Repository URL'),
      'https://github.com/acme/dags.git'
    );
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(screen.getByText('Enter a token to sync.')).toBeVisible();

    const saved = {
      enabled: true,
      repository: 'https://github.com/acme/dags.git',
    };
    mocks.put.mockResolvedValue({ data: saved });
    await user.type(screen.getByLabelText('Token'), 'ghp_new');
    await user.click(screen.getByRole('button', { name: 'Connect' }));

    await waitFor(() =>
      expect(mocks.showToast).toHaveBeenCalledWith('Git sync settings saved')
    );
    expect(mocks.put.mock.calls[0]![1].body.auth).toEqual({
      type: 'token',
      token: 'ghp_new',
    });
    // A dialog opened at once starts from the saved settings.
    expect(mocks.mutateConfig).toHaveBeenCalledWith(saved);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('tells other users that an admin sets up the git sync', () => {
    mocks.isAdmin = false;
    withoutSync();
    renderPage('', WEATHER);

    expect(
      screen.getByText(/An admin can sync DAGs and Wiki pages/)
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Set up Git sync' })
    ).not.toBeInTheDocument();
  });

  it('lets admins set up the git sync of the default namespace', () => {
    mocks.isAdmin = true;
    withoutSync();
    renderPage('', { ...WEATHER, namespace: 'default' });

    expect(screen.getByText('Git sync is off for Default')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Set up Git sync' })
    ).toBeVisible();
  });

  it('lets admins set up git sync on a node that lists no namespaces', async () => {
    mocks.isAdmin = true;
    withoutSync();
    const user = userEvent.setup();
    renderPage('');

    expect(screen.getByText('Git sync is off for default')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Set up Git sync' }));

    expect(
      screen.getByText(
        'Syncs the DAGs and Wiki pages of default with a Git repository. A save takes effect at once, and credentials are stored encrypted.'
      )
    ).toBeVisible();
  });

  it('names config.yaml when it turns the default namespace’s sync off', () => {
    mocks.isAdmin = true;
    withoutSync(SyncConfigResponseSource.config);
    renderPage('', { ...WEATHER, namespace: 'default' });

    expect(screen.getByText(/turn Git sync off/)).toHaveTextContent(
      'git_sync in the server’s config.yaml or the DAGU_GITSYNC_* environment variables turn Git sync off. Turn it on there, or remove them to set it up here.'
    );
    expect(
      screen.queryByRole('button', { name: 'Set up Git sync' })
    ).not.toBeInTheDocument();
  });

  // A remote node older than source keeps a change of the default
  // namespace's settings only until it restarts; another namespace's it keeps.
  it.each([
    ['default', false],
    ['weather', true],
  ])(
    'offers setup of %s on a remote node without source: %s',
    (namespace, offered) => {
      mocks.isAdmin = true;
      withoutSync(null);
      renderPage('', { ...WEATHER, namespace });

      expect(
        screen.queryByRole('button', { name: 'Set up Git sync' }) !== null
      ).toBe(offered);
    }
  );

  it('shows settings that config.yaml sets without letting them change', () => {
    render(
      <SyncSettingsDialog
        open
        config={{
          enabled: true,
          repository: 'https://github.com/acme/dags.git',
          branch: 'main',
          source: SyncConfigResponseSource.config,
        }}
        configError={null}
        onRetry={vi.fn()}
        remoteNode="local"
        namespaceName="Default"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    expect(screen.getByRole('note')).toHaveTextContent(
      'git_sync in the server’s config.yaml or the DAGU_GITSYNC_* environment variables set these settings.'
    );
    expect(screen.getByLabelText('Repository URL')).toHaveValue(
      'https://github.com/acme/dags.git'
    );
    expect(screen.getByLabelText('Repository URL')).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: 'Save' })
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled();
    expect(
      screen.getByRole('button', { name: 'Test connection' })
    ).toBeEnabled();
  });
});
