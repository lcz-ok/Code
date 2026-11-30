package com.lczok.code;

import android.app.IntentService;
import android.content.Intent;
import android.os.Bundle;

import androidx.annotation.Nullable;

/**
 * 接收 Termux 通过 PendingIntent 回传的命令结果，并转交给 TermuxPlugin。
 * 结果 Bundle 的键名来自 Termux 的 TermuxConstants：
 * result -> { stdout, stderr, exitCode, err, errmsg }
 */
public class TermuxResultService extends IntentService {

    public static final String EXTRA_RUN_ID = "run_id";
    private static final String EXTRA_RESULT_BUNDLE = "result";

    public TermuxResultService() {
        super("TermuxResultService");
    }

    @Override
    protected void onHandleIntent(@Nullable Intent intent) {
        if (intent == null) return;
        String runId = intent.getStringExtra(EXTRA_RUN_ID);
        Bundle bundle = intent.getBundleExtra(EXTRA_RESULT_BUNDLE);

        if (bundle == null) {
            TermuxPlugin.deliverResult(runId, "", "",
                -1, 1, "Termux 没有返回结果，请确认 Termux 已开启 allow-external-apps");
            return;
        }

        String stdout = bundle.getString("stdout", "");
        String stderr = bundle.getString("stderr", "");
        int exitCode = bundle.getInt("exitCode", -1);
        int err = bundle.getInt("err", -1);
        String errmsg = bundle.getString("errmsg", "");

        TermuxPlugin.deliverResult(runId, stdout, stderr, exitCode, err, errmsg);
    }
}
