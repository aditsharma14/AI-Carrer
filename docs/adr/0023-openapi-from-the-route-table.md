# 0023. The OpenAPI document is generated from the route table and the validation schemas

Status: Accepted   ·   Date: 2026-12-14 (written back after the work; task 15)

## Context

A hand-written API spec drifts from the code the day it is written.

## Decision

`backend/src/openapi/build.js` walks the router and converts each route's zod schema; one summary per route lives in `descriptions.js`; the spec is served at `/api/v1/openapi.json`, committed to `docs/openapi.json` with a drift test, checked against every frontend call, and diffed against a v1 snapshot for breaking changes.

## Consequences

Response bodies are not described (the code has no response schemas). Cross-field validation rules cannot be expressed in the generated schema.

## Enforced by

- Commit: `9566186`
- Tests: `backend/test/openapi.test.js`, `backend/test/apiContract.test.js`
- CI run: [49274275111](https://github.com/aditsharma14/AI-Carrer/actions/runs/49274275111)

## Revisit when

when response schemas exist and can be generated too.
