/** ticket 114 (temporary): Settings ▸ Data entry point for Pick projects from Yantra; shown only when Yantra data is found. */
import { YANTRA_IMPORT } from '#config';
import { Card, Row } from '../settings/parts';
import { Button } from '../ui';
import { openYantraPicker, useYantraFound } from './YantraPicker';

export function YantraDataCard() {
  const yes = useYantraFound();
  if (!yes) return null;
  return (
    <Card>
      <Row label={YANTRA_IMPORT.copy.settingsLabel} description={`${YANTRA_IMPORT.copy.settingsDescription} ${YANTRA_IMPORT.copy.promise}`}>
        <Button size="sm" variant="secondary" onClick={openYantraPicker}>{YANTRA_IMPORT.copy.menu}</Button>
      </Row>
    </Card>
  );
}
