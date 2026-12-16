export interface PedalParameterDefinition {
  key: string;
  label: string;
  display_name?: string;
  gtx_name?: string;
  min: number;
  max: number;
  default?: number;
  default_value?: number;
  pot_type?: string;
  step?: number;
  /** Runtime-only fixed controls stay in presets/DSP writes but are not user editable. */
  hidden?: boolean;
}

export interface Pedal {
  id: string;
  name: string;
  type: string;
  color: string;
  shape: 'rounded' | 'square' | 'circle' | 'rectangle';
  isVirtual?: boolean;
  active?: boolean;
  enabled?: boolean;
  parameters?: {
    [key: string]: number;
  };
  parameterDefs?: PedalParameterDefinition[];
  instanceId?: string;
  loopId?: string;
  metadata?: Record<string, unknown>;
}

export interface AmpStageConfig {
  head: {
    enabled: boolean;
    tubeIndex: number;
    /** Stable curated recipe identity. Absent on legacy valve-only presets. */
    modelId?: string;
    modelVersion?: number;
    controls?: Record<string, number>;
    /** Versioned recipe snapshot retained by Houston when saving presets. */
    recipe?: Record<string, unknown>;
  };
  nam: {
    enabled: boolean;
    dualMode: boolean;
    folderA?: import('./namAmpFolders').NamFolderSelection;
    folderB?: import('./namAmpFolders').NamFolderSelection;
    fileA?: string;
    fileB?: string;
  };
  ir: {
    collection?: import('./cabCollections').CabCollectionSelection;
    modelId?: string;
    artworkId?: string;
    /** Durable built-in cabinet control values, mirrored from parameters. */
    controls?: Record<string, number>;
    enabled: boolean;
    cabFile?: string;
    micFile?: string;
  };
  [key: string]: unknown;
}

export interface AmpAssetFile {
  id: string;
  kind: 'nam' | 'ir' | string;
  name: string;
  path: string;
  relativePath?: string;
  extension?: string;
  source?: string;
  assetSource?: 't3k' | 'other';
  importOrigin?: 'api' | 'plugin' | 'webkiosk' | 'usb';
  tone3000?: import('../../../../lib/tone3000').ToneAssetOrigin;
  loadable?: boolean;
  namRole?: 'amps' | 'pedals' | 'unassigned' | string;
  collectionId?: string;
  collectionName?: string;
  sourceArchive?: string;
}
