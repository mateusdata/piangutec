# PiangoTech

Teclado arranjador e piano virtual desenvolvido com **Tauri 2**, **Rust**, **React** e **TypeScript**, com suporte a **Linux**, **Windows** (WASAPI e **ASIO** de baixa latência) e **Web**.

---

## Como Importar Ritmos e Kits

### 1. Modo Music Studio (`.Music`)
- **Ritmo único:** acesse **Arquivo → Importar .Music** e selecione um ou mais arquivos `.Music`.
- **Pasta com vários ritmos:** acesse **Arquivo → Pasta .Music** e selecione a pasta que contém todos os seus arquivos `.Music`.
  - O aplicativo também lê subpastas automaticamente.
  - Pastas nomeadas `local` ou `.local` são ignoradas.

```text
Meus-Ritmos-Music/
├── Forro-01.Music
├── Piseiro-02.Music
└── Seresta-03.Music
```

### 2. Estilos `.STY` (`.sty`, `.prs`, `.sst`, `.bcs`)
- **Arquivo único:** acesse **Arquivo → Importar .STY** e selecione um ou mais arquivos `.sty` ou `.prs`.
- **Pasta com vários estilos:** acesse **Arquivo → Pasta .STY** e selecione uma pasta contendo vários arquivos `.sty` / `.prs`.
- *(Opcional)* Para timbres nos estilos `.STY`, você também pode carregar um SoundFont `.sf2` em **Arquivo**.

```text
Meus-Estilos-STY/
├── Ritmo-A.sty
├── Ritmo-B.prs
└── Ritmo-C.sty
```

### 3. Modo Kontakt (`.nkm` / `.nki` + `.STY`)
Troque para **Modo Kontakt** na barra superior e escolha uma das opções em **Arquivo**:

- **Importar um kit:** selecione a pasta de **um único kit** (contendo `.nkm` ou `.nki`, os samples e o arquivo `.sty` do ritmo).
- **Importar múltiplos kits:** selecione uma **pasta principal com várias pastas de kits dentro** (cada subpasta representa um kit). Pastas chamadas `local` ou `.local` são ignoradas.

```text
Meus-Kits-Kontakt/
├── Kit-Forro/
│   ├── Kit.nkm
│   ├── Ritmo.sty
│   └── Samples/
└── Kit-Piseiro/
    ├── Kit.nki
    ├── Ritmo.sty
    └── Samples/
```

---

## Como Rodar e Gerar Builds

### Instalar dependências
```bash
npm install
```

### Rodar em desenvolvimento
```bash
# Aplicativo Desktop (Tauri)
npm run tauri dev

# Versão Web (navegador)
npm run dev
```

### Build para Linux (`.deb`)
```bash
npm run tauri build -- --bundles deb
```
Saída: `target/release/bundle/deb/PiangoTech_<versao>_amd64.deb`

### Build para Windows (`.exe` NSIS)
```bash
npm run tauri build -- --bundles nsis
```
Saída: `target/release/bundle/nsis/PiangoTech_<versao>_x64-setup.exe`

*(No Windows com suporte ASIO, configure `CPAL_ASIO_DIR` apontando para o Steinberg ASIO SDK e `LIBCLANG_PATH` para o LLVM — também automatizado no workflow `.github/workflows/windows-nsis.yml`.)*

### Build para Navegador (Web / Site)
```bash
npm run build:web
```
Saída: pasta `dist/` pronta para publicação estática.
