# PitchCam – שלב 0

טלפון = מצלמה. הדף מצלם ב-720p, חותך מקטעים עצמאיים של 10 שניות, מעלה לשרת עם retry, ומוחק מהטלפון אחרי אישור.

## הרצה
    node server.js            # PORT, DATA_DIR אופציונליים. אין תלויות.
    node test/simulate.js     # שרת + 2 מצלמות + חיבור מקטעים
    python3 test/browser.py   # דף המצלמה האמיתי ב-Chromium עם מצלמה מדומה
    node stitch.js <gameId>   # מחבר מקטעים לקובץ MP4 לכל מצלמה (צריך ffmpeg)

## זרימה
1. `/` – פותחים משחק, מקבלים קישור מצלמה (וואטסאפ) וקישור צפייה.
2. כל טלפון שפותח את קישור המצלמה הופך למצלמה A, B, C, D (עד 4).
3. החלפת טלפון: `cam.html?g=<game>&replace=<camId>` – המצלמה החדשה יורשת את התווית.
4. "סרוק מגרש" – סימון 4 פינות + 2 שערים על תמונה קפואה. נשמר ב-`game.json` ל-homography בהמשך.

## חשוב
- **חובה HTTPS** מחוץ ל-localhost, אחרת הדפדפן לא יפתח מצלמה. פריסה לשרת עם דומיין ו-TLS (Caddy/Fly/Render + volume).
- אין אימות כרגע: מי שיש לו קישור המשחק יכול להעלות ולצפות.
- iPhone: המסך חייב להישאר דלוק והדף בחזית.

## פריסה ל-Fly.io (פעם אחת)
    brew install flyctl            # או: curl -L https://fly.io/install.sh | sh
    fly auth signup                # או fly auth login
    cd pitchcam
    # ערוך ב-fly.toml את שם האפליקציה (app = "...") לשם ייחודי
    fly launch --copy-config --no-deploy
    fly volumes create pitchdata --region fra --size 20
    fly deploy
    fly status                     # הכתובת: https://<app>.fly.dev

    # אחרי משחק: לחבר מקטעים בתוך השרת
    fly ssh console -C "node stitch.js <gameId>"
    # להוריד קובץ: fly ssh sftp get /data/<gameId>/out/cam_A_<id>.mp4
