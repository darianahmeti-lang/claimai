# AWS-Infrastruktur: Bestand, Lücken, Staging-Vorschlag

Stand 11.12.2026. **Nur Dokumentation:** In dieser Arbeit wurde nichts in AWS angelegt,
geändert oder abgefragt. Diese Sitzung hat keinen AWS-Zugang. Ob im AWS-Konto bereits
Ressourcen bestehen, ist deshalb **nicht geprüft**. Der Bestand unten beschreibt, was der
Terraform-Code anlegen würde, nicht was läuft.

Kosten sind **Richtwerte nach öffentlichen AWS-Listenpreisen für eu-central-1
(Frankfurt), in USD, ohne Steuern, nicht verifiziert**. Vor jeder Freigabe mit dem AWS
Pricing Calculator nachrechnen. Datenverkehr, Anfragen und Speicherwachstum sind nur
grob enthalten.

## 1. Was der Code heute definiert

`infrastructure/terraform-aws/` (eine Umgebung je `terraform apply`, Name
`claimai-<environment>`, `environment` = `staging` oder `production`):

| Bereich | Ressourcen | Grösse (Vorgabe) |
|---|---|---|
| Netz | VPC über 2 AZ, öffentliche, App- und Daten-Subnetze, 1 NAT-Gateway | – |
| Eingang | ALB mit TLS 1.3, HTTP→HTTPS, Healthcheck `/api/health` | – |
| Rechnen | ECS Fargate: `web` (2 Tasks), `worker` (1), `clamav` (1), `migrate` (einmalig) | web 1 vCPU/2 GB, worker 0.5/1 GB, ClamAV 0.5/3 GB |
| Datenbank | RDS PostgreSQL 16, KMS, Multi-AZ, 14 Tage Backups | db.t4g.medium, 50 GB |
| Cache/Queue | ElastiCache Redis 7 | cache.t4g.micro |
| Dokumente | S3, privat, versioniert, SSE-KMS, Lebenszyklus | – |
| Geheimnisse | Secrets Manager (Werte nie in Terraform), KMS-Schlüssel mit Rotation | – |
| Registry | ECR je Image, Scan beim Push, 20 Images | – |
| Rechte | Task-Rollen nur für den eigenen Bucket; GitHub-OIDC-Rolle, auf ein Repository und einen Branch begrenzt | – |
| Alarme | SNS, Fehlerlogs, ALB 5xx, ungesunde Ziele, Worker/ClamAV gestoppt, RDS-Speicher, Redis-Evictions | – |

Deploy (`.github/workflows/deploy.yml`): Bei jedem Push auf `main` läuft CI. Build,
Migration und Rollout laufen nur, wenn die Repository-Variable `AWS_DEPLOY_ROLE_ARN`
gesetzt ist. Heute ist sie nicht gesetzt, alle Deploy-Schritte werden übersprungen.
Die Jobs zielen auf die GitHub-Umgebung `production`.

## 2. Lücken (gefunden beim Lesen des Codes)

| # | Lücke | Folge | Vorschlag |
|---|---|---|---|
| H1 | **`AI_PROVIDER_REGION` wird auf die AWS-Region gesetzt** (`eu-central-1`). Die Anthropic-API verarbeitet aber nicht dort. | Die Konfiguration nennt einen falschen KI-Verarbeitungsort. Laut `docs/THREAT_MODEL.md` ist der Wert für Mandanten sichtbar. | Eigene Variable `ai_provider_region` (Vorgabe `global`), in diesem PR behoben. Datenstandort der KI rechtlich klären (Bedrock Zürich/Frankfurt als Alternative prüfen). |
| H2 | Nur ein Deploy-Pfad (Produktion). Für Staging fehlen eigene OIDC-Rolle, GitHub-Umgebung und Workflow. | Staging liesse sich nur von Hand ausrollen. | Zweite Rolle (Branch `main` → Staging, Tag/Freigabe → Produktion), GitHub-Umgebung `staging`. |
| H3 | `variables.tf` verweist für das Kostenmodell auf `docs/DEPLOYMENT.md`, dort steht keins. | Kosten der Grösseneinstellungen unbekannt. | Abschnitt 3 dieses Dokuments. |
| H4 | Gestufte Rechnungsextraktion: `AI_EXTRACTION_MODEL` usw. werden nicht an die Tasks übergeben. | Kein Fehler, es gelten die Vorgaben (Haiku → Sonnet). | Erst übergeben, wenn ein Wert von der Vorgabe abweichen soll. |
| H5 | Terraform-State: kein Remote-Backend konfiguriert. | Bei mehreren Personen besteht die Gefahr, den State zu verlieren oder gleichzeitig zu ändern. | S3-Backend mit Sperre, vor dem ersten `apply` einrichten (kostet Cent-Beträge). |

## 3. Kosten-Richtwerte pro Monat (730 h)

Annahmen: Fargate x86 ca. USD 0.0466 je vCPU-h und 0.0051 je GB-h, ALB ca. 0.027/h,
NAT ca. 0.052/h, öffentliche IPv4 0.005/h, RDS db.t4g.micro ca. 0.018/h und
db.t4g.medium ca. 0.074/h (Single-AZ; Multi-AZ doppelt), Redis cache.t4g.micro ca.
0.018/h. Alle Werte sind Annahmen und nicht gemessen.

| Posten | Produktion (Vorgaben) | Staging (Vorschlag) |
|---|---|---|
| web | 2 × 1 vCPU/2 GB ≈ 83 | 1 × 0.5 vCPU/1 GB ≈ 21 |
| worker | 0.5 vCPU/1 GB ≈ 21 | 0.5 vCPU/1 GB ≈ 21 |
| ClamAV | 0.5 vCPU/3 GB ≈ 28 | 0.5 vCPU/3 GB ≈ 28 |
| RDS | t4g.medium Multi-AZ ≈ 108 + Speicher ≈ 14 | t4g.micro Single-AZ ≈ 13 + 20 GB ≈ 3 |
| Redis | ≈ 13 | ≈ 13 |
| NAT-Gateway | ≈ 38 + Datenvolumen | ≈ 38 + Datenvolumen |
| ALB + öffentliche IPs | ≈ 20 + LCU, ≈ 7 | ≈ 20, ≈ 7 |
| KMS, Secrets, ECR, Logs, S3 | ≈ 10–20 | ≈ 5–10 |
| **Summe (Richtwert)** | **≈ USD 340–380 / Monat** | **≈ USD 170–190 / Monat** |

Hinzu kommen KI-Kosten pro Fall (gemessen): volle Analyse mit Sonnet 5.5 rund
USD 0.05, gestufte Extraktion rund 0.001 je Text-Rechnung und 0.015 je Scan.

Spar-Optionen für Staging:
- Ausserhalb der Testzeiten herunterfahren (ECS `desired_count` 0, RDS stoppen):
  etwa USD 60–80 / Monat bleiben (NAT, ALB, Redis, Speicher).
- NAT durch VPC-Endpunkte für S3/ECR/Logs/Secrets ersetzen. Die Tasks brauchen aber
  Ausgang zur Anthropic-API. Ohne NAT wären öffentliche IPs auf den Tasks nötig, das
  ist schwächer abgesichert. Nicht empfohlen.
- ClamAV in Staging durch den Mock-Scanner ersetzen spart rund 28 USD, testet aber
  den echten Scan nicht. Nicht empfohlen.

## 4. Vorschlag Staging (zur Freigabe, noch nicht umgesetzt)

| | |
|---|---|
| Zweck | Funktionen vor der Produktion in AWS testen (Upload, Scan, Analyse, Bericht); Voraussetzung für einen Pilot |
| Anbieter | Amazon Web Services, eu-central-1 |
| Einmalige Kosten | keine (Domain/Zertifikat über bestehende Cloudflare-/ACM-Einrichtung) |
| Laufende Kosten | Richtwert USD 170–190 / Monat dauerhaft; USD 60–80 / Monat mit Abschalten ausserhalb der Testzeiten |
| Obergrenze | AWS Budget mit Alarm bei 80 % und hartem Stopp-Hinweis, z. B. USD 200 / Monat |
| Daten | nur synthetisch (`PRODUCTION_DATA_ALLOWED=false`) |
| Alternativen | (a) weiter nur lokal/CI (kostenlos, aber kein echter Betriebstest); (b) Staging nur bei Bedarf hochfahren (`terraform apply`/`destroy`, je Testtag rund USD 6–8); (c) kleinerer Anbieter (nicht empfohlen: Produktion ist AWS) |
| Nutzen | erster Test in echter Umgebung (IAM, Secrets, S3-KMS, Netz, Alarme); Voraussetzung für Pilot und Sicherheitstest |
| Voraussetzungen | AWS-Konto mit Rechten für Terraform; Remote-State (H5); Staging-OIDC-Rolle (H2); Anthropic-Schlüssel für Staging mit eigenem Ausgabenlimit |

Empfehlung: Variante (b) zuerst (Staging bei Bedarf hochfahren). Das ist am
günstigsten und zeigt, ob der Terraform-Code ohne Änderungen läuft. Dauerhaftes
Staging erst ab dem Pilot.

## 5. Was ohne Freigabe weiter geht (kostenlos)

- `terraform validate` und `terraform plan` ohne Zugang zum Konto sind nicht möglich.
  `terraform fmt` und `validate` mit `-backend=false` prüfen nur die Syntax.
- Staging-Rolle und Staging-Workflow als Code vorbereiten (ohne `apply` wirkungslos).
- Runbooks und Monitoring-Dokumentation nachführen.
