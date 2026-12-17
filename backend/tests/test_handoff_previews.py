"""每次应用启动均只使用自己的缓存，首次运行可以读取随包的模板缩略图。"""

import io

from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings
from app.main import create_app


def client(directory):
    return TestClient(create_app(Settings(
        _env_file=None, app_env="test", data_dir=directory, database_path=directory / "app.db"
    )))


def test_template_cache_is_scoped_to_the_current_instance(tmp_path):
    url = "/api/templates/poster-fresh-v2/thumbnail"
    for name, color in (("甲", "#559922"), ("乙", "#227799")):
        directory = tmp_path / name
        target = directory / "template-previews" / "poster-fresh-v2.png"
        target.parent.mkdir(parents=True)
        Image.new("RGB", (24, 32), color).save(target)
        with client(directory) as browser:
            response = browser.get(url)
            assert response.status_code == 200
            assert response.content == target.read_bytes()


def test_blank_instance_offers_all_public_previews_without_writing_data_files(tmp_path):
    with client(tmp_path) as browser:
        templates = browser.get("/api/templates").json()["items"]
        assert len(templates) == 12
        for entry in templates:
            response = browser.get(entry["thumbnailUrl"])
            assert response.status_code == 200
            with Image.open(io.BytesIO(response.content)) as picture:
                assert picture.format == "PNG"
                assert picture.size == (
                    (1080, 1440) if entry["scenario"] == "poster" else (1200, 675)
                )
                picture.verify()
        assert browser.get("/api/templates/unknown/thumbnail").status_code == 404
        assert not (tmp_path / "template-previews").exists()
