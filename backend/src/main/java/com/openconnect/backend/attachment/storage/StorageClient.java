package com.openconnect.backend.attachment.storage;

public interface StorageClient {

    record StoredObjectInfo(long sizeBytes, byte[] headerBytes) {}

    String presignUpload(String storageKey, int expirySeconds);

    String presignDownload(String storageKey, String downloadFilename, int expirySeconds);

    StoredObjectInfo statAndReadHeader(String storageKey, int maxHeaderBytes);

    void deleteObject(String storageKey);
}
