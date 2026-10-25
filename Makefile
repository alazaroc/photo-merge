# ─────────────────────────────────────────────────────────────────────────────
# photo-merge — Makefile
# CLI publicable a npm. Versión única en package.json (raíz).
# ─────────────────────────────────────────────────────────────────────────────

# release/publish
BUMP ?=

.DEFAULT_GOAL := help
.PHONY: help install build dev release publish

## help: muestra esta ayuda
help:
	@echo "photo-merge — comandos disponibles:"
	@grep -E '^## ' $(MAKEFILE_LIST) | sed -E 's/^## /  /'

## install: instala dependencias
install:
	npm install

## build: compila TypeScript (tsc)
build:
	npm run build

## dev: ejecuta la CLI en local (tsx)
dev:
	npm run dev

# ── Versión y publicación (DOS acciones separadas) ────────────────────────────

## release: sube versión + commit + tag + push (+ draft GitHub Release si el repo es público). Sin BUMP pregunta 1/2/3 (defecto minor); con BUMP=patch|minor|major no interactivo
release:
	@git diff --quiet && git diff --cached --quiet || \
	  (echo "❌ Hay cambios sin commitear. Haz commit o stash antes de release." && exit 1)
	@BUMP="$(BUMP)"; \
	if [ -z "$$BUMP" ]; then \
	  echo "¿Qué tipo de versión quieres subir?"; \
	  echo "  1) major  (x.0.0 — cambio grande / rompe)"; \
	  echo "  2) minor  (0.x.0 — funcionalidad nueva)  [por defecto]"; \
	  echo "  3) patch  (0.0.x — arreglo menor)"; \
	  printf "Opción [1/2/3] (Enter = 2): "; \
	  read OPT; \
	  case "$$OPT" in \
	    1) BUMP=major ;; \
	    3) BUMP=patch ;; \
	    *) BUMP=minor ;; \
	  esac; \
	fi; \
	echo "→ Subiendo versión: $$BUMP"; \
	npm run build && \
	npm version $$BUMP -m "Release v%s" && \
	git push --follow-tags && \
	TAG=v$$(node -p "require('./package.json').version"); \
	if gh repo view --json visibility -q .visibility 2>/dev/null | grep -q PUBLIC; then \
	  PREV=$$(git describe --tags --abbrev=0 "$$TAG^" 2>/dev/null); \
	  if [ -n "$$PREV" ]; then RANGE="$$PREV..$$TAG"; else RANGE="$$TAG"; fi; \
	  NOTES=$$(git log --no-merges --pretty='- %s' "$$RANGE" | grep -vE '^- Release v' || true); \
	  if [ -z "$$NOTES" ]; then NOTES="- No notable changes."; fi; \
	  BODY=$$(printf '## What'"'"'s Changed\n\n%s\n' "$$NOTES"); \
	  if [ -n "$$PREV" ]; then \
	    REPO=$$(gh repo view --json nameWithOwner -q .nameWithOwner); \
	    BODY=$$(printf '%s\n\n**Full Changelog**: https://github.com/%s/compare/%s...%s\n' "$$BODY" "$$REPO" "$$PREV" "$$TAG"); \
	  fi; \
	  URL=$$(gh release create "$$TAG" --notes "$$BODY" --draft --title "$$TAG") && \
	  echo "" && \
	  echo "📝 Se ha generado un BORRADOR (draft) de la release pública: $$TAG" && \
	  echo "   Revísalo y publícalo manualmente en:" && \
	  echo "   $$URL"; \
	else \
	  echo "✅ Release (solo tag): $$TAG"; \
	fi
	@echo "💡 Para publicar el paquete a npm: make publish"

## publish: publica la versión actual del paquete a npm (build + npm publish). Acción separada de release
publish:
	@echo "→ Publicando photo-merge@$$(node -p "require('./package.json').version") a npm…"
	npm run build
	npm publish
	@echo "✅ Publicado photo-merge@$$(node -p "require('./package.json').version")"
