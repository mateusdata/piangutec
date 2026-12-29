# Instruções do Projeto (PiangoTech)

## Versionamento obrigatório em builds e pushes
- **Toda vez que gerar um novo build (Desktop `.deb` ou Web) ou fizer `git push`**, incremente o número da versão (ex.: `0.1.3` → `0.1.4`) **antes** de compilar/enviar, mantendo o mesmo número de versão sincronizado em ambos:
  - `package.json` (`"version"`)
  - `src-tauri/tauri.conf.json` (`"version"`)
- A versão é exibida automaticamente no rodapé da interface (`PiangoTech vX.Y.Z • build <hash> • Web/Desktop`).

## Branding
- O nome do software é **PiangoTech**.
- Mantenha `Music Studio` e `Modo Kontakt` exclusivamente nos dois botões de troca de modo na barra superior (`src/components/ArrangerTopbar.tsx`).
- Não altere nomes internos de crates/módulos/classes/funções, a assinatura binária `.Music` (`b"Music Studio Music\x00"`) nem caminhos locais de bibliotecas no disco.
