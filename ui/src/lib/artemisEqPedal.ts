import { ARTEMIS_EQ_BANDS, defaultEqBand, type ArtemisEqBand } from '@artemis-os/waveforms';
import type { Pedal } from '../components/views/models/virtual-stack/types';

export function isArtemisEqPedal(pedal: Pedal): boolean {
  return (pedal.parameterDefs ?? []).some(definition => definition.gtx_name === 'artemis_eq.b1_frequency');
}

export function readArtemisBands(pedal: Pedal): ArtemisEqBand[] {
  const keys = new Map(pedal.parameterDefs?.map(d => [d.gtx_name,d.key]));
  return Array.from({ length: ARTEMIS_EQ_BANDS }, (_, index) => {
    const band = defaultEqBand();
    for (const field of Object.keys(band) as (keyof ArtemisEqBand)[]) {
      const key = `b${index+1}_${field}`;
      const value = pedal.parameters?.[keys.get(`artemis_eq.${key}`) ?? key];
      if (typeof value === 'number' && Number.isFinite(value)) band[field] = value;
    }
    return band;
  });
}
