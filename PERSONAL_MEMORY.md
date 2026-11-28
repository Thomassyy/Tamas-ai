# TAMÁS AI – személyes memória (ingyenes, helyi változat)

## Működés

A személyes emlékek a böngésző `localStorage` tárhelyére kerülnek a
`tamas_ai_personal_memories_v1` kulcs alatt. Nem igényelnek külön PostgreSQL
adatbázist vagy új Render szolgáltatást.

A kliens minden chatkérésnél átadja az elmentett emlékeket a szervernek, a szerver
pedig a Gemini modell utasításához fűzi őket. Az emlékek így új beszélgetésben is
felhasználhatók ugyanabban a böngészőprofilban és ugyanazon a készüléken.

## Chatparancsok

- Mentés: `Jegyezd meg, hogy a kedvenc színem a kék.`
- Egy emlék törlése: `Felejtsd el, hogy a kedvenc színem a kék.`
- Minden emlék törlése: `Töröld az összes memóriát.`
- Emlékek megtekintése: `Mit jegyeztél meg rólam?`

A modell csak az átadott emléklistát tudja felsorolni; ha a lista üres, ezt kell
jeleznie.

## Korlátok és adatvédelem

- A memória csak ugyanabban a böngészőprofilban érhető el; másik telefonra vagy
  böngészőre nem szinkronizálódik.
- A böngésző tárhelyének törlése az emlékeket is törölheti.
- A memória nem titkosított adatbázis. A készülékhez/böngészőprofilhoz hozzáférő
  személyek hozzáférhetnek a helyben tárolt adatokhoz.
- Chatkéréskor az emlékek a többi üzenethez hasonlóan a beállított Gemini API-n
  keresztül kerülnek feldolgozásra.
- A memória nem helyettesít biztonságos felhasználói fiókot vagy több eszközös
  szinkronizációt.

## Telepítés

Ez a funkció kódmódosításokat tartalmaz a `feature/persistent-memory-postgres`
fejlesztési ágon. A működő alkalmazásba csak build- és működési tesztek, majd
külön jóváhagyás után szabad beolvasztani.
