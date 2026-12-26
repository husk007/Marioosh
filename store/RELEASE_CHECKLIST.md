# Checklista wydania

## Do rozwiązania przed wysłaniem
- [ ] Ikona Androida to domyślne logo Capacitor – podmień mipmapy na ikonę gry z `public/icon.svg` (użytą w materiałach sklepowych).
- [ ] `targetSdkVersion` = 35 – podnieś do wymaganego przez Google Play (36) przed wysłaniem.
- [ ] Ryzyko IP: nazwa i gatunek mogą kojarzyć się z Mario (Nintendo). Rozważ inną nazwę sklepową i nie używaj tego skojarzenia w opisach.
- [ ] Co-op w README wymaga jednej klawiatury, dlatego opis sklepowy go nie reklamuje.

## Wydanie
- [ ] Podpisany AAB (Play App Signing), klucz poza repozytorium
- [ ] Sprawdź applicationId – po publikacji nie można go zmienić
- [ ] targetSdk zgodny z bieżącym wymogiem Google Play
- [ ] Zrzuty ekranu: min. 2 na telefon (najlepiej 4–8, 1080×1920) z prawdziwej aplikacji, bez danych osobowych: `adb exec-out screencap -p > 01.png`; zapisz w `fastlane/metadata/android/<język>/images/phoneScreenshots/`
- [ ] Publiczny URL polityki prywatności
- [ ] E-mail wsparcia: erwin.slabuszewski@gmail.com (potwierdź, że ma być publiczny)
- [ ] Nowe konto dewelopera osobiste: test zamknięty z 12 testerami przez 14 dni
