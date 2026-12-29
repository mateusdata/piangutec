import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NativeArrangerConsole, type NativeArrangerConsoleProps } from "./NativeArrangerConsole";
import { DEFAULT_VELOCITY_CURVE } from "./VelocitySettings";
import type { MidiConfig, MusicPackageSummary } from "../types/engine";

function createMockArranger(): MusicPackageSummary {
  return {
    loaded: true,
    file_name: "Josiran_Pisadinha_GR.Music",
    file_path: "/tmp/Josiran_Pisadinha_GR.Music",
    version: "1.4.4",
    source_format: "music",
    soundfont_name: "FluidR3_GM.sf2",
    instruments: [
      { index: 0, name: "Metronome", zone_count: 4, has_samples: true, is_drumkit: true },
      { index: 1, name: "BANDONEON VA7 ST SOLO", zone_count: 12, has_samples: true, is_drumkit: false },
      { index: 2, name: "SANFONA JEAN", zone_count: 10, has_samples: true, is_drumkit: false },
    ],
    styles: [
      {
        id: 1,
        name: "Josiran Pisadinha (GR)",
        category: "GABRIEL RODRIGUES GR",
        sections: [
          "Intro 1",
          "Intro 2",
          "Variation 1",
          "Variation 2",
          "Variation 3",
          "Variation 4",
          "Fill 1",
          "Ending 1",
        ],
      },
    ],
    active_style_index: 0,
    active_section: "Variation 1",
    pending_section: null,
    upper1_instrument: 1,
    upper2_instrument: null,
    lower_instrument: null,
    split_key: 54,
    split_enabled: true,
    chord_scan_lower: true,
    chord_scan_upper: false,
    upper_octave: 0,
    transpose: 0,
    bpm: 85,
    tempo_locked: false,
    rhythm_playing: false,
    sync_start: true,
    auto_fill: true,
    detected_chord_root: 0,
    detected_chord_quality: "Major",
    detected_chord: "C",
    chord_mode: "fingered_3_7",
    track_volumes: [1, 1, 1, 1, 1, 1, 1, 1],
    track_instruments: [null, null, null, null, null, null, null, null],
    ots_presets: [],
    beat_position: 0,
  };
}

function createMockMidiConfig(): MidiConfig {
  return {
    selected_port: null,
    channel: 0,
    microtonal_multichannel: false,
    transpose: 0,
    key_range_mode: "Full88",
    velocity_curve: DEFAULT_VELOCITY_CURVE.map(([x, y]) => [x, y]),
    cc_mappings: [],
  };
}

function buildProps(overrides: Partial<NativeArrangerConsoleProps> = {}): NativeArrangerConsoleProps {
  return {
    arranger: createMockArranger(),
    midiConfig: createMockMidiConfig(),
    masterVolumeDb: -4,
    sustainOn: false,
    activeNotes: [],
    canStepStyle: true,
    velocitySettingsReady: true,
    styleControlHidden: false,
    originalBpm: 85,
    onToggleStyleControl: vi.fn(),
    onResetTempo: vi.fn(),
    onStopPlayback: vi.fn(),
    onExitApp: vi.fn(),
    onVelocityCurveChange: vi.fn(),
    onTogglePlay: vi.fn(),
    onSectionClick: vi.fn(),
    onTransportFlag: vi.fn(),
    onBpmChange: vi.fn(),
    onTempoLockToggle: vi.fn(),
    onMasterVolumeChange: vi.fn(),
    onTrackVolumeChange: vi.fn(),
    onVoiceChange: vi.fn(),
    onApplyOts: vi.fn(),
    onToggleSustain: vi.fn(),
    onPanic: vi.fn(),
    onPrevStyle: vi.fn(),
    onNextStyle: vi.fn(),
    onPickInstrumentDialog: vi.fn(),
    onPickSoundfontDialog: vi.fn(),
    onOpenVelocitySettings: vi.fn(),
    onNoteOn: vi.fn(),
    onNoteOff: vi.fn(),
    ...overrides,
  };
}

describe("NativeArrangerConsole (100% HTML/CSS PSR-SX900)", () => {
  it("renders full hardware console without any skin <img> assets", () => {
    const { container } = render(<NativeArrangerConsole {...buildProps()} />);
    expect(container.querySelectorAll("img").length).toBe(0);
    expect(screen.getByLabelText("Caixa de som left")).toBeInTheDocument();
    expect(screen.getByLabelText("Caixa de som right")).toBeInTheDocument();
    expect(screen.getByLabelText("PiangoTech")).toBeInTheDocument();
    expect(screen.queryByLabelText("SOBAT ORG")).not.toBeInTheDocument();
    expect(screen.getByLabelText("PT-SX900")).toBeInTheDocument();
    expect(screen.getByTestId("style-control-strip")).toBeInTheDocument();
    expect(screen.getByTestId("virtual-keyboard")).toBeInTheDocument();
  });

  it("displays F1-F6 shortcuts and dynamically disables unavailable rhythm sections", () => {
    render(<NativeArrangerConsole {...buildProps()} />);
    expect(screen.getByRole("button", { name: "Start / Stop" })).toHaveAttribute("aria-keyshortcuts", "F1");
    expect(screen.getByRole("button", { name: "Intro 1" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Intro 3" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Variation 1" })).toHaveAttribute("aria-keyshortcuts", "F5");
    expect(screen.getByRole("button", { name: "Variation 2" })).toHaveAttribute("aria-keyshortcuts", "F6");
    expect(screen.getByRole("button", { name: "Fill 1" })).toHaveAttribute("aria-keyshortcuts", "1");
    expect(screen.getByRole("button", { name: "Fill 2" })).toHaveAttribute("aria-keyshortcuts", "2");
    expect(screen.getByRole("button", { name: "Fill 3" })).toHaveAttribute("aria-keyshortcuts", "3");
    expect(screen.getByRole("button", { name: "Fill 4" })).toHaveAttribute("aria-keyshortcuts", "4");
  });

  it("removes Style Control strip completely when TAB hides it, while keeping TAB/STOP/EXIT/Keyboard accessible", () => {
    const props = buildProps({ styleControlHidden: true });
    render(<NativeArrangerConsole {...props} />);
    expect(screen.queryByTestId("style-control-strip")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /TAB/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Exit" })).toBeInTheDocument();
    expect(screen.getByTestId("virtual-keyboard")).toBeInTheDocument();
  });

  it("switches left wing between speaker grille and 8 hardware sliders via SLIDER / MAIN buttons", () => {
    render(<NativeArrangerConsole {...buildProps()} />);
    expect(screen.getByLabelText("Caixa de som left")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Slider Panel" }));
    expect(screen.getByLabelText("Painel de Sliders")).toBeInTheDocument();
    expect(screen.getByLabelText("Fader Drum")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Main Panel" }));
    expect(screen.getByLabelText("Caixa de som left")).toBeInTheDocument();
  });

  it("triggers RESET TAP TEMPO, STOP, EXIT, and TAB callbacks cleanly", () => {
    const props = buildProps();
    render(<NativeArrangerConsole {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset Tempo" }));
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    fireEvent.click(screen.getByRole("button", { name: "Exit" }));
    fireEvent.click(screen.getByRole("button", { name: /TAB/i }));
    expect(props.onResetTempo).toHaveBeenCalledTimes(1);
    expect(props.onStopPlayback).toHaveBeenCalledTimes(1);
    expect(props.onExitApp).toHaveBeenCalledTimes(1);
    expect(props.onToggleStyleControl).toHaveBeenCalledTimes(1);
  });
});
