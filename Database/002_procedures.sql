CREATE OR ALTER PROCEDURE usp_topup
  @admin BIGINT, @target BIGINT, @jumlah DECIMAL(20,2),
  @key VARCHAR(100), @hash VARCHAR(64), @catatan VARCHAR(200) = NULL,
  @result VARCHAR(20) OUTPUT, @tx_id BIGINT OUTPUT, @stored_hash VARCHAR(64) OUTPUT
AS
BEGIN
  SET XACT_ABORT ON;
  SET @result = NULL; SET @tx_id = NULL; SET @stored_hash = NULL;
  BEGIN TRY
    BEGIN TRAN;
    -- Claim the key; a concurrent duplicate blocks here until we commit/rollback.
    INSERT INTO transaksi (tipe, id_pengirim, id_penerima, dibuat_oleh, jumlah, idempotency_key, request_hash, catatan)
    VALUES ('TOPUP', NULL, @target, @admin, @jumlah, @key, @hash, @catatan);
    SET @tx_id = SCOPE_IDENTITY();

    UPDATE dompet SET saldo = saldo + @jumlah, diupdate_pada = SYSDATETIMEOFFSET()
    WHERE id_akun = @target;
    IF @@ROWCOUNT = 0
    BEGIN
      ROLLBACK; SET @result = 'NOT_FOUND'; SET @tx_id = NULL; RETURN;
    END

    COMMIT;
    SET @result = 'OK';
  END TRY
  BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;
    SET @tx_id = NULL;
    IF ERROR_NUMBER() IN (2601, 2627)
    BEGIN
      SELECT @tx_id = id_transaksi, @stored_hash = request_hash
      FROM transaksi WHERE dibuat_oleh = @admin AND idempotency_key = @key;
      IF @tx_id IS NULL THROW;                
      SET @result = 'DUPLICATE';
    END
    ELSE THROW;
  END CATCH
END
GO

CREATE OR ALTER PROCEDURE usp_transfer
  @pengirim BIGINT, @penerima BIGINT, @jumlah DECIMAL(20,2),
  @key VARCHAR(100), @hash VARCHAR(64), @catatan VARCHAR(200) = NULL,
  @result VARCHAR(20) OUTPUT, @tx_id BIGINT OUTPUT, @stored_hash VARCHAR(64) OUTPUT
AS
BEGIN
  SET XACT_ABORT ON;
  SET @result = NULL; SET @tx_id = NULL; SET @stored_hash = NULL;

  -- prevent deadlock
  DECLARE @lo BIGINT = CASE WHEN @pengirim < @penerima THEN @pengirim ELSE @penerima END;
  DECLARE @hi BIGINT = CASE WHEN @pengirim < @penerima THEN @penerima ELSE @pengirim END;
  DECLARE @w BIGINT;

  BEGIN TRY
    BEGIN TRAN;

    -- 1. Claim the key (concurrent duplicate blocks here, then gets error 2601).
    INSERT INTO transaksi (tipe, id_pengirim, id_penerima, dibuat_oleh, jumlah, idempotency_key, request_hash, catatan)
    VALUES ('TRANSFER', @pengirim, @penerima, @pengirim, @jumlah, @key, @hash, @catatan);
    SET @tx_id = SCOPE_IDENTITY();

    -- 2. Lock both wallets in fixed order.
    SELECT @w = id_dompet FROM dompet WITH (UPDLOCK, ROWLOCK) WHERE id_akun = @lo;
    IF @@ROWCOUNT = 0 BEGIN ROLLBACK; SET @result = 'NOT_FOUND'; SET @tx_id = NULL; RETURN; END
    SELECT @w = id_dompet FROM dompet WITH (UPDLOCK, ROWLOCK) WHERE id_akun = @hi;
    IF @@ROWCOUNT = 0 BEGIN ROLLBACK; SET @result = 'NOT_FOUND'; SET @tx_id = NULL; RETURN; END

    -- 3. Guarded debit (atomic, no read-then-write).
    UPDATE dompet SET saldo = saldo - @jumlah, diupdate_pada = SYSDATETIMEOFFSET()
    WHERE id_akun = @pengirim AND saldo >= @jumlah;
    IF @@ROWCOUNT = 0
    BEGIN
      -- Rollback also frees the claimed key, so the user can retry after a top-up.
      ROLLBACK; SET @result = 'INSUFFICIENT_FUNDS'; SET @tx_id = NULL; RETURN;
    END

    -- 4. Credit.
    UPDATE dompet SET saldo = saldo + @jumlah, diupdate_pada = SYSDATETIMEOFFSET()
    WHERE id_akun = @penerima;

    -- 5. Invoice (same transaction: a rolled-back transfer can never leave an invoice).
    INSERT INTO invoice (id_transaksi, id_pengirim, id_penerima)
    VALUES (@tx_id, @pengirim, @penerima);

    COMMIT;
    SET @result = 'OK';
  END TRY
  BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK;               -- any error: balances unchanged
    SET @tx_id = NULL;
    IF ERROR_NUMBER() IN (2601, 2627)
    BEGIN
      SELECT @tx_id = id_transaksi, @stored_hash = request_hash
      FROM transaksi WHERE dibuat_oleh = @pengirim AND idempotency_key = @key;
      IF @tx_id IS NULL THROW;
      SET @result = 'DUPLICATE';
    END
    ELSE THROW;
  END CATCH
END
GO
