from unittest import TestCase, mock

from backend import artemis_acp_runtime as acp, runtime_controls, rpc
from backend.preset_firmware import preset_settings_from_payload


class InputBufferTests(TestCase):
    @mock.patch.object(runtime_controls, "preset_firmware_settings")
    def test_legacy_api_reads_typed_preset_settings(self, settings):
        settings.return_value = {"inputBuffersDisabled": True, "dryRun": False}
        self.assertTrue(runtime_controls.input_buffer_state()["disabled"])
        settings.assert_called_once_with(None)

    @mock.patch.object(runtime_controls, "preset_firmware_settings")
    def test_legacy_api_applies_typed_preset_settings(self, settings):
        for disabled in (True, False):
            settings.return_value = {"inputBuffersDisabled": disabled, "dryRun": False}
            self.assertEqual(runtime_controls.input_buffer_state(disabled)["disabled"], disabled)
            settings.assert_called_with({"inputBuffersDisabled": disabled})

    @mock.patch.object(acp, "_client")
    def test_native_settings_confirm_readback_and_never_use_text(self, client_context):
        client = client_context.return_value.__enter__.return_value
        client._houston_acp_feature_bits = acp.FEATURE_PRESET_SETTINGS
        for disabled in (True, False):
            client.preset_settings_set.return_value = {"input_buffers_disabled": disabled}
            self.assertEqual(acp.preset_firmware_settings({"inputBuffersDisabled": disabled}, dry_run=False),
                             {"inputBuffersDisabled": disabled, "dryRun": False})
            client.preset_settings_set.assert_called_with(input_buffers_disabled=disabled)
        client.preset_settings_get.return_value = {"input_buffers_disabled": True}
        self.assertTrue(acp.preset_firmware_settings(dry_run=False)["inputBuffersDisabled"])
        for result in ({}, {"input_buffers_disabled": None}, {"input_buffers_disabled": 1}, {"input_buffers_disabled": False}):
            client.preset_settings_set.return_value = result
            with self.assertRaises(RuntimeError):
                acp.preset_firmware_settings({"inputBuffersDisabled": True}, dry_run=False)
        client.text_exec.assert_not_called()

    @mock.patch.object(acp, "_client")
    def test_unsupported_firmware_fails_before_mutation(self, client_context):
        client = client_context.return_value.__enter__.return_value
        client._houston_acp_feature_bits = 0x03BF
        with self.assertRaisesRegex(RuntimeError, "update the firmware"):
            acp.preset_firmware_settings({"inputBuffersDisabled": True}, dry_run=False)
        client.preset_settings_set.assert_not_called()
        client.text_exec.assert_not_called()

    @mock.patch.object(acp, "_client")
    def test_dry_run_does_not_claim_hardware_changed(self, client):
        self.assertEqual(acp.preset_firmware_settings({"inputBuffersDisabled": True}, dry_run=True),
                         {"inputBuffersDisabled": None, "dryRun": True})
        client.assert_not_called()

    @mock.patch.object(rpc, "preset_firmware_settings")
    def test_general_rpc_validates_and_forwards_settings(self, settings):
        for invalid in (None, [], {"unknown": True}, {"inputBuffersDisabled": 1}, {"inputBuffersDisabled": None}):
            with self.assertRaises(rpc.RpcError):
                rpc._method_runtime_preset_settings_set(None, {"presetSettings": invalid})
        settings.assert_not_called()
        settings.return_value = {"inputBuffersDisabled": True, "dryRun": False}
        self.assertEqual(rpc._method_runtime_preset_settings_set(None, {"presetSettings": {"inputBuffersDisabled": True}}),
                         {"presetSettings": settings.return_value})
        settings.assert_called_once_with({"inputBuffersDisabled": True})

    def test_legacy_and_current_saved_settings(self):
        self.assertEqual(preset_settings_from_payload({}), {})
        for disabled in (True, False):
            self.assertEqual(preset_settings_from_payload({"metadata": {"input_buffers_disabled": disabled}}),
                             {"inputBuffersDisabled": disabled})
            self.assertEqual(preset_settings_from_payload({"metadata": {
                "input_buffers_disabled": not disabled, "ui_state": {"input_buffers_disabled": disabled}}}),
                {"inputBuffersDisabled": disabled})

    @mock.patch.object(rpc, "input_buffer_state")
    def test_rpc_validates_boolean_and_forwards_state(self, state):
        for invalid in [None, "false", 0, 1]:
            with self.assertRaises(rpc.RpcError):
                rpc._method_runtime_input_buffers_set(None, {"disabled": invalid})
        state.assert_not_called()
        state.return_value = {"disabled": True}
        self.assertEqual(rpc._method_runtime_input_buffers_set(None, {"disabled": True}),
                         {"inputBuffers": {"disabled": True}})
        state.assert_called_once_with(True)
