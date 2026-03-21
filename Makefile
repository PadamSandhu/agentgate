.PHONY: install dev dev-api build test typecheck demo clean

install:
	npm install --no-package-lock

dev-api:
	npm run dev:api

dev:
	npm run dev

build:
	npm run build

test:
	npm test

typecheck:
	npm run typecheck

demo:
	npm run demo

clean:
	rm -rf .next dist coverage *.sqlite
