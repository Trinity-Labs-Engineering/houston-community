import { ArrowRight, AudioWaveform, Box, Boxes, Cable, CircuitBoard, Radio, Speaker, Waves } from 'lucide-react';
import type { CaptureGear } from '../../../../lib/capture';
import logo from '../../../../assets/tone3000-wordmark.svg';

export const gearTypes = {
  'amp-cab': { title: 'Amp + Cab', description: 'Amplifier and mic’d cabinet', hookup: 'Return the cabinet mic through a mic preamp.', icon: Boxes },
  amp: { title: 'Amp Head', description: 'Direct amp, without cabinet', hookup: 'Connect the amp to a suitable load box. Use its line output for the return.', icon: Box },
  cab: { title: 'Cabinet', description: 'Speaker cabinet and microphone', hookup: 'Feed the cabinet from a power amp. Return the mic through a preamp.', icon: Speaker },
  pedal: { title: 'Pedal', description: 'Drive, distortion or fuzz', hookup: 'Connect each loop send to the pedal input and its output to the loop return.', icon: CircuitBoard },
  outboard: { title: 'Outboard', description: 'Compressor, preamp or tape', hookup: 'Connect the loop send to the processor input and its line output to the return.', icon: Cable },
  experimental: { title: 'Experimental', description: 'Other signal chains', hookup: 'Connect the selected loops in signal order and return an instrument or line-level signal.', icon: Waves },
};

export function CaptureGearSetup({ gear, setGear, chain, routing, setRouting, onStart, onLevels }: {
  gear: CaptureGear; setGear: (gear: CaptureGear) => void; chain: string;
  routing: boolean; setRouting: (routing: boolean) => void;
  onStart: () => void; onLevels: () => void;
}) {
  return <div className="capture-wizard">
    <div className="capture-stage-heading"><h3>{routing ? 'Check Your Connections' : 'What Are You Capturing?'}</h3>
      <img src={logo} alt="TONE3000" /></div>
    {routing ? <>
      <div className="capture-route"><Radio /><span>Send</span><ArrowRight /><strong>{chain}</strong><ArrowRight /><span>Return</span></div>
      <p>{gearTypes[gear].hookup} Houston plays a short test signal and adjusts the return to around −8 dBFS before recording.</p>
      <p>The sweep takes 3 min 10 sec. Keep your gear settings still while it plays.</p>
    </> : <div className="capture-gear-grid">{(Object.keys(gearTypes) as CaptureGear[]).map(key => {
      const { title, description, icon: Icon } = gearTypes[key];
      return <button className="capture-gear" key={key} aria-pressed={key === gear} onClick={() => setGear(key)}>
        <Icon /><span><strong>{title}</strong><small>{description}</small></span>
      </button>;
    })}</div>}
    <div className="capture-stage-actions">
      {routing && <><button className="capture-button" onClick={() => setRouting(false)}>Back</button>
        <button className="capture-button" onClick={onLevels}>Check Levels</button></>}
      <button className="capture-button capture-primary" onClick={routing ? onStart : () => setRouting(true)}>
        {routing ? <AudioWaveform /> : <ArrowRight />}{routing ? 'Calibrate & Record' : 'Next'}</button>
    </div>
  </div>;
}
