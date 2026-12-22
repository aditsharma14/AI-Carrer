cd /c/MyCode/AI-Carrer
R=docs/audit/round-1
(cd backend && echo '$ cd backend && npm run test:coverage' && npm run test:coverage 2>&1) > $R/A2-backend-coverage.txt 2>&1
(cd frontend && echo '$ cd frontend && npm run test:coverage' && npm run test:coverage 2>&1) > $R/A3-frontend-coverage.txt 2>&1
(cd frontend && echo '$ cd frontend && npm run check:bundle' && npm run check:bundle 2>&1) > $R/A4-bundle.txt 2>&1
(cd ai_service && echo '$ cd ai_service && python -m pytest -q' && python -m pytest -q 2>&1) > $R/A5-pytest.txt 2>&1
echo done > $R/gates.done
