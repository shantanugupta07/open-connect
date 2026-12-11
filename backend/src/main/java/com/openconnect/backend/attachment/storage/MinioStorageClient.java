package com.openconnect.backend.attachment.storage;

import com.openconnect.backend.common.exception.ApiException;
import com.openconnect.backend.config.AppProperties;
import io.minio.BucketExistsArgs;
import io.minio.GetObjectArgs;
import io.minio.GetPresignedObjectUrlArgs;
import io.minio.MakeBucketArgs;
import io.minio.MinioClient;
import io.minio.RemoveObjectArgs;
import io.minio.StatObjectArgs;
import io.minio.StatObjectResponse;
import io.minio.errors.ErrorResponseException;
import io.minio.http.Method;
import java.io.InputStream;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

@Component
public class MinioStorageClient implements StorageClient {

    private static final Logger log = LoggerFactory.getLogger(MinioStorageClient.class);

    private final MinioClient minioClient;
    private final String bucket;
    private final AtomicBoolean bucketEnsured = new AtomicBoolean(false);

    public MinioStorageClient(AppProperties properties) {
        AppProperties.Minio cfg = properties.minio();
        this.bucket = cfg.bucket();
        this.minioClient = MinioClient.builder()
                .endpoint(cfg.endpoint())
                .credentials(cfg.accessKey(), cfg.secretKey())
                .build();
    }

    @Override
    public String presignUpload(String storageKey, int expirySeconds) {
        ensureBucketExists();
        try {
            return minioClient.getPresignedObjectUrl(
                    GetPresignedObjectUrlArgs.builder()
                            .method(Method.PUT)
                            .bucket(bucket)
                            .object(storageKey)
                            .expiry(expirySeconds, TimeUnit.SECONDS)
                            .build()
            );
        } catch (Exception ex) {
            log.error("Failed to presign upload URL for {}", storageKey, ex);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "STORAGE_ERROR", "Unable to generate upload URL");
        }
    }

    @Override
    public String presignDownload(String storageKey, String downloadFilename, int expirySeconds) {
        ensureBucketExists();
        try {
            String safeDisposition = "attachment; filename=\"" + downloadFilename.replace("\"", "") + "\"";
            return minioClient.getPresignedObjectUrl(
                    GetPresignedObjectUrlArgs.builder()
                            .method(Method.GET)
                            .bucket(bucket)
                            .object(storageKey)
                            .expiry(expirySeconds, TimeUnit.SECONDS)
                            .extraQueryParams(Map.of("response-content-disposition", safeDisposition))
                            .build()
            );
        } catch (Exception ex) {
            log.error("Failed to presign download URL for {}", storageKey, ex);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "STORAGE_ERROR", "Unable to generate download URL");
        }
    }

    @Override
    public StoredObjectInfo statAndReadHeader(String storageKey, int maxHeaderBytes) {
        ensureBucketExists();
        try {
            StatObjectResponse stat = minioClient.statObject(
                    StatObjectArgs.builder()
                            .bucket(bucket)
                            .object(storageKey)
                            .build()
            );
            long lengthToRead = Math.min(stat.size(), maxHeaderBytes);
            byte[] header = new byte[0];
            if (lengthToRead > 0) {
                try (InputStream is = minioClient.getObject(
                        GetObjectArgs.builder()
                                .bucket(bucket)
                                .object(storageKey)
                                .offset(0L)
                                .length(lengthToRead)
                                .build())) {
                    header = is.readNBytes((int) lengthToRead);
                }
            }
            return new StoredObjectInfo(stat.size(), header);
        } catch (ErrorResponseException ex) {
            if ("NoSuchKey".equals(ex.errorResponse().code())) {
                throw ApiException.badRequest("FILE_NOT_UPLOADED", "File has not been uploaded to storage yet");
            }
            log.error("MinIO error inspecting {}", storageKey, ex);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "STORAGE_ERROR", "Unable to verify uploaded file");
        } catch (Exception ex) {
            log.error("Failed to inspect object {}", storageKey, ex);
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "STORAGE_ERROR", "Unable to verify uploaded file");
        }
    }

    @Override
    public void deleteObject(String storageKey) {
        try {
            minioClient.removeObject(
                    RemoveObjectArgs.builder()
                            .bucket(bucket)
                            .object(storageKey)
                            .build()
            );
        } catch (Exception ex) {
            log.warn("Failed to delete object {} from MinIO: {}", storageKey, ex.getMessage());
        }
    }

    private void ensureBucketExists() {
        if (bucketEnsured.get()) {
            return;
        }
        synchronized (this) {
            if (bucketEnsured.get()) {
                return;
            }
            try {
                boolean exists = minioClient.bucketExists(BucketExistsArgs.builder().bucket(bucket).build());
                if (!exists) {
                    minioClient.makeBucket(MakeBucketArgs.builder().bucket(bucket).build());
                    log.info("Created MinIO bucket '{}'", bucket);
                }
                bucketEnsured.set(true);
            } catch (Exception ex) {
                log.error("Could not verify/create MinIO bucket '{}': {}", bucket, ex.getMessage());
                throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "STORAGE_UNAVAILABLE", "Object storage is currently unavailable");
            }
        }
    }
}
