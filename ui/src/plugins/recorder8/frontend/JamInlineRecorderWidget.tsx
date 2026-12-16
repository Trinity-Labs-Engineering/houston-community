import { Recorder8ControlsSurface } from './Recorder8ControlsSurface';

export interface JamInlineRecorderWidgetProps {
  switchesActive?: boolean;
  tracksOpen?: boolean;
  trackPage?: number;
  songName?: string;
  waveformGains?: { left: number; right: number };
  onPlaybackChange?: (playing: boolean) => void;
  songTempo?: number | null;
  songTempoSource?: 'unset' | 'auto' | 'manual';
  onSongTempoChange?: (tempo: number | null, source: 'unset' | 'auto' | 'manual') => void;
  songTimeSignatureNumerator?: number;
  songTimeSignatureDenominator?: number;
  songCountInBars?: number;
  onSongTimingChange?: (numerator: number, denominator: number, countInBars: number) => void;
}

export function JamInlineRecorderWidget({ switchesActive, tracksOpen, trackPage, songName, waveformGains, onPlaybackChange, songTempo, songTempoSource, onSongTempoChange, songTimeSignatureNumerator, songTimeSignatureDenominator, songCountInBars, onSongTimingChange }: JamInlineRecorderWidgetProps) {
  return <Recorder8ControlsSurface switchesActive={switchesActive} tracksOpen={tracksOpen} trackPage={trackPage} songName={songName} syncSongTempo={false} embedded waveformGains={waveformGains} onPlaybackChange={onPlaybackChange} songTempo={songTempo} songTempoSource={songTempoSource} onSongTempoChange={onSongTempoChange} songTimeSignatureNumerator={songTimeSignatureNumerator} songTimeSignatureDenominator={songTimeSignatureDenominator} songCountInBars={songCountInBars} onSongTimingChange={onSongTimingChange} />;
}
