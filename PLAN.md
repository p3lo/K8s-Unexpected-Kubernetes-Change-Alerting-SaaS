# Kompletný plán vývoja: K8s Drift Alerting SaaS

Tento dokument slúži ako centrálny bod pre sledovanie postupu vývoja. Popisuje architektúru, dátový tok a obsahuje detailný checklist úloh od MVP až po produkčné nasadenie.

## 1. Architektúra a Dátový Tok

1.  **K8s Drift Agent (Go):** Beží v zákazníckom clusteri. Používa Kubernetes `SharedInformerFactory` na sledovanie zmien v reálnom čase (Deployments, StatefulSets, ConfigMaps, Secrets, Ingress, RBAC).
2.  **Smart Diffing:** Keď agent zachytí zmenu (Update event), porovná starý objekt s novým. Odfiltruje "šum" (napr. zmeny v `status`, `metadata.resourceVersion`, `metadata.managedFields`). Ak zistí reálnu zmenu v špecifikácii (`spec`), vygeneruje JSON/YAML patch.
3.  **Webhook Delivery:** Agent odošle HTTP POST request (Webhook) s obsahom driftu (cluster ID, namespace, kind, name, diff, timestamp) na náš SaaS Backend.
4.  **Backend API (Hono / Bun):** Prijme webhook, overí API kľúč, deduplikuje eventy (napr. ak sa jeden deployment updatuje 5x za minútu, pošle len jeden sumárny alert) a uloží záznam do PostgreSQL databázy. Beží natívne na Bun.
5.  **Alerting & Routing (Backend):** Na základe nastavení používateľa odošle backend notifikáciu na Slack, Email alebo PagerDuty s detailom, čo presne sa zmenilo.
6.  **Frontend Dashboard (React Router v7 / Vite):** SPA Zákazník sa prihlási, vidí timeline zmien naprieč svojimi clustermi, môže filtrovať podľa namespace/resource a nastavovať notifikačné kanály. Vyvíjané cez Vite a Bun.

---

## 2. Roadmapa a Sledovanie Úloh (Checklist)

### Fáza 1: Core Agent Logic (Go) - [x] Hotovo
- [x] **Setup In-Cluster & Out-of-Cluster konfigu:** Aby sa dal agent spúšťať aj lokálne voči minikube/kind.
- [x] **Implementácia K8s Informers:** Napojenie na základné resources (Deployment, ConfigMap, Secret).
- [x] **Smart Filtering (Šum):** Funkcia, ktorá zahodí eventy, ak sa zmenil len `status` alebo `managedFields`.
- [x] **Diff Generátor:** Knižnica na porovnanie starého a nového YAMLu (napr. `github.com/google/go-cmp/cmp` alebo JSON Patch knižnice) a extrakciu reálnych zmien.
- [x] **Webhook Sender:** Logika na bezpečné (HTTPS, Retry logika, API Key hlavička) odoslanie diff eventu na backend.

### Fáza 2: Backend API & Databáza (Hono / Bun) - [ ] Na pláne
- [ ] **Návrh Databázovej Schémy:**
    - Tabuľky: `Organizations`, `Users`, `Clusters`, `DriftEvents`, `AlertRules`.
- [ ] **Setup ORM (Drizzle / Prisma):** Napojenie na PostgreSQL (lokálne cez Docker).
- [ ] **Webhook Endpoint (`POST /api/webhooks/drift`):**
    - Validácia payloadu (Zod).
    - Autentifikácia agenta (API kľúč v hlavičke priradený ku clusteru).
    - Uloženie eventu do DB.
- [ ] **REST API pre Frontend:** Endpoiny pre získanie eventov (`GET /api/events`), správu clusterov a integrácií.
- [ ] **Notifikačný Engine (Základ):** Integrácia aspoň jedného kanála (napr. odoslanie správy na Discord/Slack webhook pri prijatí driftu).

### Fáza 3: Frontend Dashboard (React Router v7) - [ ] Na pláne
- [ ] **Autentifikácia:** Setup autentifikácie a routing flow cez React Router (`loader`, `action`).
- [ ] **Layout & Navigácia:** Základný shell aplikácie so shadcn/ui alebo Tailwind (Sidebar, Header).
- [ ] **Dashboard (Timeline):** Zobrazenie zoznamu drift eventov v čase (najnovšie hore).
- [ ] **Event Detail View:** Kliknutie na event zobrazí pekný "Git-like" diff vizuál (červená staré, zelená nové), aby používateľ okamžite videl zmenu.
- [ ] **Cluster Management UI:** Stránka pre pridanie nového clusteru a vygenerovanie inštalačného príkazu (`helm install ... --set api.apiKey=XXX`).

### Fáza 4: Integrácia & Testovanie - [ ] Na pláne
- [ ] **End-to-End Test (Lokálne):**
    - Spustiť Kind/Minikube.
    - Nasadiť Agenta.
    - Zmeniť manuálne nejaký Deployment v K8s.
    - Overiť, či sa event zobrazil v React Router frontende.
- [ ] **Optimalizácia Agent Memory Footprintu:** Profilovanie Go agenta, aby neprekročil 50-100MB RAM.

### Fáza 5: Distribúcia a Go-To-Market - [ ] Na pláne
- [ ] **Dokončenie Helm Chartu:** Parametrizácia resources, zafixovanie image tagov.
- [ ] **CI/CD Pipeline (GitHub Actions):**
    - Automatický build a push Docker image-u pre Agenta na Docker Hub / GHCR.
    - Automatický lint/test pre Backend a Frontend.
- [ ] **Landing Page:** Predstavenie produktu (na React Router).
- [ ] **Soft Launch:** Vypustenie MVP na testovanie (napr. pre seba a kamošov).