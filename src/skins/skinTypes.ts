export interface SkinLedConfig {
  /** Horizontal center within the button in percent (0..100) */
  xPct: number;
  /** Vertical center within the button in percent (0..100) */
  yPct: number;
  /** Width of the LED in percent of button width (0..100) */
  wPct: number;
  /** Height of the LED in percent of button height (0..100) */
  hPct: number;
}

export interface SkinColors {
  primary: string;
  secondary: string;
  off: string;
}

export interface SkinHeader {
  gridW: number;
  upperH: number;
  lowerH: number;
  totalH: number;
  ledEnabled: boolean;
  defaultLed: SkinLedConfig;
  colors: SkinColors;
}

export interface SkinControlDef {
  id: number;
  maxItems: number;
  count: number;
  rows: number;
  cols: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  startIndex: number;
  led?: SkinLedConfig;
  colors?: SkinColors;
}

export interface ParsedSkinPart {
  partIndex: number;
  fileName: string;
  header: SkinHeader;
  controls: SkinControlDef[];
  backgroundUrl: string;
}

export interface SkinAssets {
  sliderH?: string;
  sliderV?: string;
  volume?: string;
  value?: string;
  valueDot?: string;
  joystick?: string;
  joystickVip?: string;
}

export interface LoadedSkinBundle {
  id: string;
  name: string;
  isDefault: boolean;
  parts: Record<number, ParsedSkinPart>;
  partIndices: number[];
  assets: SkinAssets;
  /** Object URLs created for this skin so we can revoke them on unload */
  objectUrls: string[];
}

export interface StoredSkinMeta {
  id: string;
  name: string;
  createdAt: number;
}

export interface StoredSkinRecord extends StoredSkinMeta {
  files: Record<string, Blob>;
}
