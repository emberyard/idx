import { CLI_PATH } from '#config';
import { TriangleAlert } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { cn } from '../lib/cn';
import { Button, Input } from '../ui';
import { Row } from './parts';

/**
 * ticket 792 (S13): one path row for every CLI. Detect sits in the same place, and the status line is left-aligned,
 * so a missing command does not jump to the right on one row and the left on another.
 */
export function CliPathField({
  label, description, inputLabel, placeholder, maxLength, value, disabled, detecting, onChange, onBlur, onDetect, statusTestId, found, warn, status, extra,
}: {
  label: string;
  description: string;
  inputLabel: string;
  placeholder: string;
  maxLength: number;
  value: string;
  disabled: boolean;
  detecting: boolean;
  onChange(value: string): void;
  onBlur(): void;
  onDetect(): void;
  statusTestId: string;
  found: boolean | undefined;
  warn: boolean;
  status: string;
  extra?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const quiet = !editing && !value && found === false && status === CLI_PATH.missingHere;
  return (
    <Row label={label} compact={quiet} description={<span className="sr-only">{description}</span>}>
      <div className="flex w-full max-w-settings-field flex-col items-start gap-1" data-cli-path={statusTestId}>
        <div className={cn('flex w-full items-center gap-2', quiet && 'justify-end')}>
          {quiet ? (
            <p role="status" data-testid={statusTestId} data-found="false" className="sr-only">{status}</p>
          ) : (
            <Input aria-label={inputLabel} placeholder={placeholder} spellCheck={false} maxLength={maxLength}
              className="min-w-0 flex-1 font-mono text-xs" disabled={disabled} value={value}
              onChange={(e) => onChange(e.target.value)} onBlur={() => { onBlur(); if (!value) setEditing(false); }}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          )}
          {quiet ? <Button size="sm" variant="ghost-muted" onClick={() => setEditing(true)}>Set a path</Button> : null}
          <Button size="sm" variant="outline" disabled={detecting} onClick={onDetect}>{detecting ? 'Detecting…' : 'Detect'}</Button>
        </div>
        {quiet ? null : (
          <p role="status" data-testid={statusTestId} data-found={found === undefined ? undefined : String(found)}
            className={warn && status !== CLI_PATH.missingHere ? 'w-full text-left text-xs text-foreground' : 'w-full text-left text-xs text-muted-foreground'}>
            {warn && status !== CLI_PATH.missingHere ? <TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" /> : null}{status}
          </p>
        )}
        {extra}
      </div>
    </Row>
  );
}
