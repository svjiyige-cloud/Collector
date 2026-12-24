# THIS FILE IS AUTO-GENERATED. DO NOT MODIFY!!

# Copyright 2020-2023 Tauri Programme within The Commons Conservancy
# SPDX-License-Identifier: Apache-2.0
# SPDX-License-Identifier: MIT

-keep class pro.instantdb.collector.* {
  native <methods>;
}

-keep class pro.instantdb.collector.WryActivity {
  public <init>(...);

  void setWebView(pro.instantdb.collector.RustWebView);
  java.lang.Class getAppClass(...);
  int getId();
  java.lang.String getVersion();
  int startActivity(...);
}

-keep class pro.instantdb.collector.Ipc {
  public <init>(...);

  @android.webkit.JavascriptInterface public <methods>;
}

-keep class pro.instantdb.collector.RustWebView {
  public <init>(...);

  void loadUrlMainThread(...);
  void loadHTMLMainThread(...);
  void evalScript(...);
}

-keep class pro.instantdb.collector.RustWebChromeClient,pro.instantdb.collector.RustWebViewClient {
  public <init>(...);
}
