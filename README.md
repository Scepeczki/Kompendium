# Kompendium

## ⬇ [Pobierz Kompendium na Windows](https://github.com/Scepeczki/Kompendium/releases/latest)

Na stronie wydania pobierz plik `Kompendium_…_x64-setup.exe` i uruchom go.
Gdy Windows pokaże „System Windows ochronił ten komputer”, kliknij
„Więcej informacji” → „Uruchom mimo to”. Kolejne wersje program pobiera sam.

---

Notatki do nauki: kafelki (definicje, twierdzenia, przykłady), ścieżki,
PDF-y i powtórki. Wszystko leży na twoim komputerze — w tym repozytorium
jest tylko program, żadnych notatek.

**Wersja stabilna: 1.1** — całość działa od notatki do powtórki.

## Co potrafi

- **Biblioteka kafelków.** Definicje, twierdzenia, przykłady i zadania.
  Każdy kafelek może mieć wersje, strony, zdjęcia, wzory i źródła z PDF-ów.
- **Ścieżki.** Mapa ze strzałkami oraz Linia do czytania jak książka:
  rozdziały, notatki, komentarze na marginesie i spis treści. Linia
  wraca dokładnie tam, gdzie skończyłeś czytać.
- **Wygląd Linii.** Ustawiasz odstępy, styl rozdziałów (podkreślenie,
  kreski, ozdobnik, pasek, kapitaliki), wysunięcie i numerację.
- **Nauka sektorami.** Najpierw mapowanie, potem przerwa, test zakryty
  i test czatem. Terminy wylicza FSRS. Słabe kafelki powtarzasz
  wcześniej. Nowe i zmienione kafelki doczytujesz osobno. Szczegóły:
  [docs/JAK-DZIALA-NAUKA.md](docs/JAK-DZIALA-NAUKA.md).
- **Powtórki.** Lista na dziś i na jutro, sekcja „W toku” oraz zaległości.
- **PDF-y** obok kafelków. Program pamięta stronę i powiększenie.
- **Program na Windows.** Działa z ikony przy zegarku, wysyła
  powiadomienia i robi codzienne kopie. Ctrl+Z cofa wszystko.
  Aktualizacje pobiera sam.

## 🗺️ Roadmap

- 📱 **Telefon.** Kompendium na telefonie, z synchronizacją z komputerem
  i z pracą bez internetu.
- 🤖 **AI i automatyzacja.** Połączenie z AI i zautomatyzowanie żmudnych
  czynności.
- 🧠 **Nauka.** Dalsze doskonalenie systemu, spis w Nauce ze zwijanymi
  sektorami, statystyki i mapa jako tablica.
- 🧭 **Skrypt i mapa.** Przegląd obu oraz mapa pojęć z powiązaniami między
  kafelkami.
- ✍️ **Edytor.** Szybkie wstawianie środowisk (twierdzenie, dowód) oraz
  pełny LaTeX i TikZ.
- 🎨 **Wygląd i wygoda.** Poprawki graficzne i funkcjonalne, nowy układ
  paska bocznego.

Szczegóły: [ROADMAP.md](ROADMAP.md).

## Dla autora

- Opis i plany: [VISION.md](VISION.md), [ROADMAP.md](ROADMAP.md), [SLOWNIK.md](SLOWNIK.md)
- Kod: [app/](app/) (React + TypeScript), program na Windows: [app/src-tauri/](app/src-tauri/) (Tauri)
- Nowa wersja: `cd app && npm run wydaj`
