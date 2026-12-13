import type {
  LoadedSkinBundle,
  ParsedSkinPart,
  SkinAssets,
  SkinColors,
  SkinControlDef,
  SkinHeader,
  SkinLedConfig,
} from "./skinTypes";

export const DEFAULT_SKIN_ID = "builtin:yamaha-psr-sx900";
export const DEFAULT_SKIN_NAME = "YAMAHA PSR-SX900 (Padrão)";

/**
 * Convert Delphi TColor (0x00BBGGRR) to a CSS hex color (#RRGGBB).
 * Pure blue (#0000ff) is lifted slightly for legibility on dark hardware panels.
 */
export function delphiColorToCss(raw: number, fallback: string): string {
  if (!Number.isFinite(raw) || raw < 0) return fallback;
  const r = raw & 0xff;
  const g = (raw >>> 8) & 0xff;
  const b = (raw >>> 16) & 0xff;
  // Pure #0000ff on dark charcoal is dim on LCD monitors; lift to vibrant Yamaha LED blue.
  if (r === 0 && g === 0 && b >= 240) {
    return "#3b82f6";
  }
  const toHex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function parseSkinText(
  text: string,
  partIndex: number,
  fileName: string,
  backgroundUrl: string,
): ParsedSkinPart {
  const rawLines = text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith(";"));

  if (rawLines.length === 0) {
    throw new Error(`Arquivo de skin vazio: ${fileName}`);
  }

  const headerNums = rawLines[0].split(/\s+/).map(Number);
  const gridW = headerNums[0] > 0 ? headerNums[0] : 180;
  const upperH = headerNums[1] > 0 ? headerNums[1] : 50;
  const lowerH = Number.isFinite(headerNums[2]) && headerNums[2] >= 0 ? headerNums[2] : 0;
  const totalH = upperH + lowerH;
  const ledEnabled = (headerNums[3] ?? 1) !== 0;

  const defaultLed: SkinLedConfig = {
    xPct: Number.isFinite(headerNums[4]) ? headerNums[4] : 50,
    yPct: Number.isFinite(headerNums[5]) ? headerNums[5] : 50,
    wPct: Number.isFinite(headerNums[6]) ? headerNums[6] : 17,
    hPct: Number.isFinite(headerNums[7]) ? headerNums[7] : 9,
  };

  const defaultColors: SkinColors = {
    primary: delphiColorToCss(headerNums[8], "#3b82f6"),
    secondary: delphiColorToCss(headerNums[9], "#ef4444"),
    off: Number.isFinite(headerNums[10])
      ? delphiColorToCss(headerNums[10], "#1f2937")
      : "#1f2937",
  };

  const header: SkinHeader = {
    gridW,
    upperH,
    lowerH,
    totalH,
    ledEnabled,
    defaultLed,
    colors: defaultColors,
  };

  const controls: SkinControlDef[] = [];
  for (let i = 1; i < rawLines.length; i++) {
    const nums = rawLines[i].split(/\s+/).map(Number);
    if (nums.length < 10 || nums.slice(0, 10).some((n) => !Number.isFinite(n))) {
      continue;
    }

    const [id, maxItems, count, rows, cols, x1, y1, x2, y2, startIndex] = nums;
    if (x2 <= x1 || y2 <= y1 || count <= 0 || rows <= 0 || cols <= 0) {
      continue;
    }

    let led: SkinLedConfig | undefined;
    if (nums.length >= 14 && nums.slice(10, 14).every((n) => Number.isFinite(n))) {
      led = {
        xPct: nums[10],
        yPct: nums[11],
        wPct: nums[12],
        hPct: nums[13],
      };
    }

    let colors: SkinColors | undefined;
    if (nums.length >= 16 && Number.isFinite(nums[14]) && Number.isFinite(nums[15])) {
      colors = {
        primary: delphiColorToCss(nums[14], defaultColors.primary),
        secondary: delphiColorToCss(nums[15], defaultColors.secondary),
        off: Number.isFinite(nums[16])
          ? delphiColorToCss(nums[16], defaultColors.off)
          : defaultColors.off,
      };
    }

    controls.push({
      id,
      maxItems,
      count,
      rows,
      cols,
      x1,
      y1,
      x2,
      y2,
      startIndex,
      led,
      colors,
    });
  }

  return {
    partIndex,
    fileName,
    header,
    controls,
    backgroundUrl,
  };
}

function findImageForStem(
  lowerMap: Map<string, { name: string; blob: Blob }>,
  stem: string,
): { name: string; blob: Blob } | undefined {
  const lowerStem = stem.toLowerCase();
  for (const ext of [".jpg", ".jpeg", ".png", ".webp"]) {
    const hit = lowerMap.get(`${lowerStem}${ext}`);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Builds a LoadedSkinBundle from a flat map of skin files (extracted from `.Skinz`
 * or imported from a `.Skin` directory).
 */
export async function buildSkinBundleFromFiles(
  id: string,
  name: string,
  files: Record<string, Blob>,
  isDefault = false,
): Promise<LoadedSkinBundle> {
  const lowerMap = new Map<string, { name: string; blob: Blob }>();
  for (const [fileName, blob] of Object.entries(files)) {
    const base = fileName.split(/[\\/]/).pop() || fileName;
    if (!base || base.endsWith("~")) continue;
    lowerMap.set(base.toLowerCase(), { name: base, blob });
  }

  // Find candidate .Skin files; prefer one that has a matching image (<stem>.jpg/.png)
  const skinCandidates = Array.from(lowerMap.values()).filter((entry) =>
    entry.name.toLowerCase().endsWith(".skin"),
  );

  if (skinCandidates.length === 0) {
    throw new Error("Nenhum arquivo .Skin encontrado na skin selecionada.");
  }

  let primarySkin = skinCandidates.find((entry) => {
    const stem = entry.name.slice(0, -5);
    return Boolean(findImageForStem(lowerMap, stem));
  });
  if (!primarySkin) {
    primarySkin = skinCandidates[0];
  }

  const primaryStem = primarySkin.name.slice(0, -5);
  const primaryImage = findImageForStem(lowerMap, primaryStem);
  if (!primaryImage) {
    throw new Error(
      `Imagem de fundo não encontrada para "${primarySkin.name}" (esperado ${primaryStem}.jpg ou .png).`,
    );
  }

  const objectUrls: string[] = [];
  const makeUrl = (blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    objectUrls.push(url);
    return url;
  };

  try {
    const parts: Record<number, ParsedSkinPart> = {};
    const primaryText = await primarySkin.blob.text();
    parts[0] = parseSkinText(primaryText, 0, primarySkin.name, makeUrl(primaryImage.blob));

    // Discover additional .Part files: either "1.Part", "2.Part" or "<stem>#1.Part", "<stem>#2.Part"
    const partEntries = Array.from(lowerMap.values()).filter((entry) =>
      entry.name.toLowerCase().endsWith(".part"),
    );

    for (const partEntry of partEntries) {
      const partStem = partEntry.name.slice(0, -5);
      let partIndex: number | null = null;

      const numericMatch = partStem.match(/^(\d+)$/);
      if (numericMatch) {
        partIndex = Number(numericMatch[1]);
      } else {
        const hashMatch = partStem.match(/#(\d+)$/);
        if (hashMatch) {
          partIndex = Number(hashMatch[1]);
        }
      }

      if (partIndex === null || !Number.isFinite(partIndex) || partIndex <= 0) {
        continue;
      }

      const partImg = findImageForStem(lowerMap, partStem);
      const partBgUrl = partImg ? makeUrl(partImg.blob) : parts[0].backgroundUrl;
      const partText = await partEntry.blob.text();
      parts[partIndex] = parseSkinText(partText, partIndex, partEntry.name, partBgUrl);
    }

    const pickAsset = (fileName: string): string | undefined => {
      const hit = lowerMap.get(fileName.toLowerCase());
      return hit ? makeUrl(hit.blob) : undefined;
    };

    const assets: SkinAssets = {
      sliderH: pickAsset("SliderH.png"),
      sliderV: pickAsset("SliderV.png"),
      volume: pickAsset("Volume.png"),
      value: pickAsset("Value.png"),
      valueDot: pickAsset("ValueDot.png"),
      joystick: pickAsset("Joystick.png"),
      joystickVip: pickAsset("JoystickVIP.png"),
    };

    const partIndices = Object.keys(parts)
      .map(Number)
      .sort((a, b) => a - b);

    return {
      id,
      name,
      isDefault,
      parts,
      partIndices,
      assets,
      objectUrls,
    };
  } catch (err) {
    for (const url of objectUrls) {
      URL.revokeObjectURL(url);
    }
    throw err;
  }
}

export function revokeSkinBundle(bundle: LoadedSkinBundle | null | undefined): void {
  if (!bundle) return;
  for (const url of bundle.objectUrls) {
    URL.revokeObjectURL(url);
  }
}

/**
 * Loads the built-in default YAMAHA PSR-SX900 skin bundled in `public/skins/default-sx900/`.
 */
export async function loadDefaultSx900Skin(): Promise<LoadedSkinBundle> {
  const base = `${import.meta.env.BASE_URL || "/"}skins/default-sx900`;
  const [skinRes, part1Res] = await Promise.all([
    fetch(`${base}/0.Skin`),
    fetch(`${base}/1.Part`),
  ]);

  if (!skinRes.ok) {
    throw new Error(`Falha ao carregar skin padrão (0.Skin: HTTP ${skinRes.status})`);
  }

  const parts: Record<number, ParsedSkinPart> = {};
  parts[0] = parseSkinText(await skinRes.text(), 0, "0.Skin", `${base}/0.jpg`);

  if (part1Res.ok) {
    parts[1] = parseSkinText(await part1Res.text(), 1, "1.Part", `${base}/1.jpg`);
  }

  return {
    id: DEFAULT_SKIN_ID,
    name: DEFAULT_SKIN_NAME,
    isDefault: true,
    parts,
    partIndices: Object.keys(parts)
      .map(Number)
      .sort((a, b) => a - b),
    assets: {
      sliderH: `${base}/SliderH.png`,
      sliderV: `${base}/SliderV.png`,
      volume: `${base}/Volume.png`,
      valueDot: `${base}/ValueDot.png`,
    },
    objectUrls: [],
  };
}
