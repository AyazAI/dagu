// Copyright The Dagu Authors
// SPDX-License-Identifier: GPL-3.0-or-later

import { FileText, X } from 'lucide-react';
import type { ReactElement } from 'react';
import { IconButton } from '@/components/ui/icon-button';
import { FileEditor, type FileEditorProps } from '@/features/files/FileEditor';
import { useI18n } from '@/i18n/I18nProvider';

/** A file that Git sync does not track, named and open in the editor. */
export function FilePanel({
  onClose,
  ...editor
}: FileEditorProps & {
  /** Shows a close button, as in a dialog. */
  onClose?: () => void;
}): ReactElement {
  const { ts } = useI18n();
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b px-4">
        <FileText
          className="size-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <h2
          className="min-w-0 flex-1 truncate font-mono text-sm font-medium"
          title={editor.path}
        >
          {editor.path}
        </h2>
        {onClose && (
          <IconButton icon={X} label={ts('Close')} onClick={onClose} />
        )}
      </header>
      <div className="min-h-0 flex-1">
        <FileEditor {...editor} />
      </div>
    </div>
  );
}
