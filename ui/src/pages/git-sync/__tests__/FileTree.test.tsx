// Copyright The Dagu Authors
// SPDX-License-Identifier: GPL-3.0-or-later

import { render, screen } from '@testing-library/react';
import userEvent from '@/test/userEvent';
import useSWR, { SWRConfig } from 'swr';
import { describe, expect, it, vi } from 'vitest';

// The listing of the top folder, which answers once it is released.
const listing = vi.hoisted(() => {
  let release = () => {};
  const ready = new Promise<void>((resolve) => (release = resolve));
  return { ready, release: () => release() };
});

vi.mock('@/hooks/api', () => ({
  useQuery: (path: string, init: unknown) =>
    useSWR([path, JSON.stringify(init)], async () => {
      await listing.ready;
      return {
        entries: [
          { name: 'scripts', type: 'dir', ignored: false },
          { name: 'etl.yaml', type: 'file', ignored: false, dag: 'etl' },
        ],
      };
    }),
}));

import { FileTree } from '../FileTree';

describe('FileTree', () => {
  it('takes the focus with Tab once a late listing comes', async () => {
    const user = userEvent.setup();
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <FileTree
          remoteNode="local"
          selected={null}
          onOpen={() => {}}
          rows={[]}
          label="Files"
        />
      </SWRConfig>
    );
    expect(screen.getByText('Loading...')).toBeVisible();

    listing.release();
    const first = await screen.findByRole('treeitem', { name: 'scripts' });
    await user.tab();

    expect(first).toHaveFocus();
  });
});
