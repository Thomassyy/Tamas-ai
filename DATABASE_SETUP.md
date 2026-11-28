# TAMÁS AI – PostgreSQL tartós memória előkészítés

Ez a mappa a felhőalapú adattárolás adatbázis-sémáját tartalmazza.

## Mit fog tárolni?

- Beszélgetések és üzenetek.
- Különálló személyes emlékek (kulcs/érték formában).
- XAUUSD ügyletek és kereskedési tanulságok.
- Alkalmazás-beállítások.

## Fontos biztonsági feltétel

A webalkalmazás jelenleg nyilvánosan elérhető, ezért személyes vagy kereskedési adatokat **nem szabad** olyan API-végpontra írni, amely bárki számára hozzáférhető. A következő fejlesztési lépésben hitelesítést kell beépíteni, és minden adatbázis-lekérdezést a hitelesített tulajdonos azonosítójához kell kötni. A böngészőből érkező `owner_id` önmagában nem tekinthető hitelesítésnek.

## Render beállítás

1. Hozz létre egy külön Render PostgreSQL adatbázist.
2. A Render adatbázis belső kapcsolati címét a webszolgáltatás `DATABASE_URL` környezeti változójába kell majd tenni.
3. A kapcsolati címet soha ne küldd el chatben, és ne tedd GitHubra.
4. A `schema.sql` fájlt egyszer kell lefuttatni az új adatbázison.
5. A frontend és a szerver integrációja csak a hitelesítés elkészülte után kapcsolható be.

A séma önmagában még nem aktiválja a memóriát; ez egy előkészítő adatbázis-migráció.
