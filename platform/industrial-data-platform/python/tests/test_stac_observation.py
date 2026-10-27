import unittest

from python.stac_observation import adapt_stac_item


class StacObservationTests(unittest.TestCase):
    def test_partial_item_keeps_interval_quality_and_lineage(self) -> None:
        result = adapt_stac_item(
            {
                "acquisitionId": "stac-acquisition-17",
                "receivedAt": "2026-10-25T12:00:00.000Z",
                "sourceDigest": "c" * 64,
                "sourceUrl": "https://catalog.example.test/items/yard-thermal-17",
                "feature": {
                    "type": "Feature",
                    "stac_version": "1.1.0",
                    "id": "yard-thermal-17",
                    "collection": "thermal-yard",
                    "bbox": [-82.42, 42.95, -82.38, 43.01],
                    "geometry": None,
                    "properties": {
                        "start_datetime": "2026-10-25T11:45:00.000Z",
                        "end_datetime": "2026-10-25T11:55:00.000Z",
                        "eo:cloud_cover": 37,
                    },
                    "assets": {},
                    "links": [],
                },
            }
        )

        observation = result["observation"]
        self.assertEqual(observation["presence"], "partial")
        self.assertEqual(observation["coverage"]["missing"], ["geometry", "assets"])
        self.assertEqual(observation["observationInterval"]["scale"], "UTC")
        self.assertEqual(result["spatialIndexItem"]["sourceIds"], [observation["id"]])

    def test_invalid_digest_is_refused(self) -> None:
        with self.assertRaises(ValueError):
            adapt_stac_item(
                {
                    "acquisitionId": "bad",
                    "receivedAt": "2026-10-25T12:00:00.000Z",
                    "sourceDigest": "not-a-digest",
                    "sourceUrl": "https://catalog.example.test/items/bad",
                    "feature": {
                        "type": "Feature",
                        "stac_version": "1.1.0",
                        "id": "bad",
                        "properties": {"datetime": "2026-10-25T11:45:00.000Z"},
                        "assets": {},
                        "links": [],
                    },
                }
            )


if __name__ == "__main__":
    unittest.main()
