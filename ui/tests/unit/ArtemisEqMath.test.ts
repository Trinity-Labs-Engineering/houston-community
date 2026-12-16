import { describe, expect, it } from 'vitest';
import { artemisEqResponseDb, artemisEqResponseCurve, artemisEqResponsePoints, artemisEqCoefficients, defaultEqBand } from '@artemis-os/waveforms';
import { migrateArtemisEq } from '../../src/lib/artemisEqMigration';
import { hydrateVirtualStack } from '../../src/lib/presetEditorState';
import { PEDAL_BY_NAME } from '../../src/lib/presetPedalCatalog';

describe('Artemis EQ response and saved state', () => {
  it('is exactly flat for absent, disabled and zero-gain bands at every sample rate', () => {
    for (const rate of [8000,44100,48000,96000,192000]) for (const frequency of [20,100,1000,10000,20000]) {
      expect(artemisEqResponseDb(frequency,[],rate)).toBe(0);
      expect(artemisEqResponseDb(frequency,[{ ...defaultEqBand(),gain:24 }],rate)).toBe(0);
      expect(artemisEqResponseDb(frequency,[{ ...defaultEqBand(),enabled:1,q:0,frequency:NaN }],rate)).toBe(0);
    }
  });
  it('matches the audible bell centre and shelf midpoint measured by the native tests', () => {
    for (const rate of [8000,44100,48000,96000,192000]) for (const shape of [0,1,2]) for (const gain of [-24,-6,6,24]) {
      expect(artemisEqResponseDb(1000,[{ ...defaultEqBand(),enabled:1,shape,gain }],rate)).toBeCloseTo(shape ? gain/2 : gain,5);
    }
  });
  it('Q narrows bells and steepens directional shelves without overshoot', () => {
    const base = { ...defaultEqBand(),enabled:1,gain:-12 };
    expect(Math.abs(artemisEqResponseDb(1600,[{...base,q:8}]))).toBeLessThan(Math.abs(artemisEqResponseDb(1600,[{...base,q:.3}])));
    for (const shape of [1,2]) for (const q of [.1,1,18]) {
      const band = {...base,shape,q};
      const values = Array.from({length:100},(_,i) => artemisEqResponseDb(20*1000**(i/99),[band]));
      expect(Math.min(...values)).toBeGreaterThanOrEqual(-12.00001);
      expect(Math.max(...values)).toBeLessThanOrEqual(.00001);
      values.slice(1).forEach((v,i) => expect(shape === 1 ? v-values[i] : values[i]-v).toBeGreaterThanOrEqual(-.00001));
    }
    expect(artemisEqResponseDb(2000,[{...base,shape:1,q:18}])).toBeGreaterThan(artemisEqResponseDb(2000,[{...base,shape:1,q:.1}]));
  });
  it('clamps malformed settings and respects the real Nyquist frequency', () => {
    expect(artemisEqCoefficients({enabled:1,frequency:Infinity,gain:NaN,q:0,shape:NaN},0)).toEqual([1,0,0,1,0,0]);
    expect(artemisEqCoefficients({enabled:1,frequency:20000,gain:24,q:0,shape:2},8000).every(Number.isFinite)).toBe(true);
    const band = {...defaultEqBand(),enabled:1,frequency:18000,gain:12};
    expect(artemisEqResponseDb(15000,[band],44100)).not.toBeCloseTo(artemisEqResponseDb(15000,[band],96000),1);
  });
  it('cuts bass or treble at zero gain, with Q matching the native corner response', () => {
    for (const rate of [8000,44100,48000,96000,192000]) for (const shape of [3,4]) {
      const band = { ...defaultEqBand(),enabled:1,shape,q:Math.SQRT1_2 };
      expect(artemisEqResponseDb(shape === 3 ? 100 : 3000,[band],rate)).toBeLessThan(-18);
      expect(Math.abs(artemisEqResponseDb(shape === 3 ? 3000 : 100,[band],rate))).toBeLessThan(.1);
      expect(artemisEqResponseDb(1000,[band],rate)).toBeCloseTo(-3.0103,4);
      for (const q of [.1,1,18]) for (const gain of [-24,0,24]) {
        expect(artemisEqResponseDb(1000,[{...band,q,gain}],rate)).toBeCloseTo(20*Math.log10(q),5);
      }
      expect(artemisEqResponseDb(100,[{...band,enabled:0}],rate)).toBe(0);
      artemisEqResponseCurve([band],rate,25).forEach((db,i) => {
        expect(db).toBeCloseTo(artemisEqResponseDb(20*1000**(i/24),[band],rate),7);
      });
      expect(artemisEqCoefficients({...band,frequency:Infinity,q:NaN,gain:NaN},rate).every(Number.isFinite)).toBe(true);
    }
  });
  it('plots the notch null, its Q-dependent width, and both eighth-order cuts', () => {
    for (const rate of [8000,44100,48000,96000,192000]) {
      const notch = {...defaultEqBand(), enabled:1, shape:5, q:18};
      expect(artemisEqResponsePoints([notch],rate,100).find(p => p.hz === 1000)?.db).toBe(-Infinity);
      expect(artemisEqResponseDb(1000,[notch],rate)).toBe(-Infinity);
      expect(artemisEqResponseDb(1100,[notch],rate)).toBeGreaterThan(-1);
      expect(artemisEqResponseDb(1100,[{...notch,q:1}],rate)).toBeLessThan(-12);
      for (const shape of [6,7]) {
        const cut = {...notch, shape, q:Math.SQRT1_2};
        for (const f of [500,1000,2000]) {
          const ratio = Math.tan(Math.PI*f/rate) / Math.tan(Math.PI*1000/rate);
          expect(artemisEqResponseDb(f,[cut],rate)).toBeCloseTo(-10*Math.log10(1+ratio**(shape === 6 ? -16 : 16)),6);
        }
        artemisEqResponseCurve([cut],rate,25).forEach((db,i) =>
          expect(db).toBeCloseTo(artemisEqResponseDb(20*1000**(i/24),[cut],rate),7));
      }
    }
  });
  it('upgrades existing Artemis shape bounds before hydration can clamp cuts to shelves', () => {
    const template = PEDAL_BY_NAME.get('artemis eq')!;
    const defs = template.parameterDefs!.map(def => def.gtx_name?.endsWith('_shape') ? {...def,max:4,max_val:4} : def);
    for (const definitions of [{parameter_defs:defs}, {parameterDefs:defs}, {metadata:{parameter_defs:defs}}]) {
      const source = { id:template.id,name:template.name,instance_id:'existing-eq',enabled:false,parameters:{...template.parameters,b1_enabled:1,b1_shape:3,b2_enabled:1,b2_shape:4,b3_shape:7},...definitions };
      const upgraded = migrateArtemisEq(source);
      expect(migrateArtemisEq(upgraded)).toBe(upgraded);
      const [pedal] = hydrateVirtualStack([source]);
      expect(pedal).toMatchObject({instanceId:'existing-eq',enabled:false,parameters:{b1_shape:3,b2_shape:4,b3_shape:7}});
      expect(pedal.parameterDefs!.filter(def => def.gtx_name?.endsWith('_shape')).every(def => def.max === 7)).toBe(true);
      expect(defs.find(def => def.gtx_name?.endsWith('_shape'))!.max).toBe(4);
    }
  });
  it('hydrates legacy settings into Artemis EQ without changing their instance identity', () => {
    for (const name of ['11-Band Graphic EQ','11-Band Parametric EQ']) {
      const original = {name,id:'legacy',instance_id:'placed-eq',type:'eq',enabled:false,parameters:name.includes('Graphic')?{'graphiceq.g6':6}:{'eqs.fs1k':6,'eqs.Qs1k':7}};
      const result = migrateArtemisEq(original);
      expect(migrateArtemisEq(result)).toBe(result);
      const [pedal] = hydrateVirtualStack([original]);
      expect(pedal).toMatchObject({name:'Artemis EQ',instanceId:'placed-eq',enabled:false,parameters:{b6_enabled:1,b6_frequency:1000,b6_gain:6,b1_enabled:0}});
      expect(pedal.metadata?.artemis_eq_migration).toMatchObject({parameters:original.parameters,response_changed:true});
    }
  });
});
